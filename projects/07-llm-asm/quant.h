#ifndef AK_QUANT_H
#define AK_QUANT_H
#ifdef AK_FREESTANDING
#include "bare/runtime.h"
#else
#include <math.h>
#include <stdint.h>
#include <string.h>
#define AK_ASM
#endif

enum { F32=0, F16=1, Q4_0=2, Q8_0=8, Q4_K=12, Q5_K=13, Q6_K=14, BF16=30 };

#ifdef NASM_KERNELS
extern AK_ASM float dot32(const float *, const float *, unsigned);
extern AK_ASM int dot8(const int8_t *, const int8_t *);
extern AK_ASM uint64_t dot4pair(const uint8_t *, const int8_t *);
extern AK_ASM void axpy(float *, const float *, unsigned, float);
#else
static float dot32(const float *x, const float *weights, unsigned n) {
    /* Match the four SSE2 lanes, scalar tail and horizontal_sum in kernels.asm.
       Changing this order can move later activations across quantization bins. */
    float a = 0, b = 0, c = 0, d = 0;
    unsigned i = 0;
    for (; i + 3 < n; i += 4) {
        a += x[i] * weights[i];
        b += x[i+1] * weights[i+1];
        c += x[i+2] * weights[i+2];
        d += x[i+3] * weights[i+3];
    }
    for (; i < n; i++) a += x[i] * weights[i];
    return (a + c) + (b + d);
}

static int dot8(const int8_t *weights, const int8_t *x) {
    int sum = 0;
    for (int i = 0; i < 32; i++) sum += weights[i] * x[i];
    return sum;
}

static uint64_t dot4pair(const uint8_t *q, const int8_t *x) {
    int a = 0, b = 0;
    for (int i = 0; i < 32; i++) {
        a += (q[i] & 15) * x[i];
        b += (q[i] >> 4) * x[i + 32];
    }
    return ((uint64_t)(uint32_t)b << 32) | (uint32_t)a;
}

static void axpy(float *y, const float *x, unsigned n, float scale) {
    for (unsigned i = 0; i < n; i++) y[i] += x[i] * scale;
}
#endif

static size_t row_size(unsigned type, unsigned n) {
    switch (type) {
    case F32: return n * sizeof(float);
    case F16: case BF16: return n * 2;
    case Q4_0: return n % 32 ? 0 : n / 32 * 18;
    case Q8_0: return n % 32 ? 0 : n / 32 * 34;
    case Q4_K: return n % 256 ? 0 : n / 256 * 144;
    case Q5_K: return n % 256 ? 0 : n / 256 * 176;
    case Q6_K: return n % 256 ? 0 : n / 256 * 210;
    default: return 0;
    }
}

static inline float half(const uint8_t *ptr) {
#ifdef AK_FREESTANDING
    return expand_half((unsigned)ptr[0] | ((unsigned)ptr[1] << 8));
#else
    _Float16 h;
    memcpy(&h, ptr, 2);
    return (float)h;
#endif
}

static inline float bfloat(const uint8_t *ptr) {
    float value = 0;
    memcpy((uint8_t *)&value + 2, ptr, 2);
    return value;
}

/* Each K superblock holds 8 groups of 32 values. The first four scales
   and offsets occupy six low bits each. Group 4..7 share their top bits. */
static inline unsigned scale6(const uint8_t *s, unsigned group) {
    return group < 4 ? s[group] & 63 : (s[group + 4] & 15) | (s[group - 4] >> 6) << 4;
}

static inline unsigned min6(const uint8_t *s, unsigned group) {
    return group < 4 ? s[group + 4] & 63 : (s[group + 4] >> 4) | (s[group] >> 6) << 4;
}

static void unpack(float *y, const uint8_t *data, unsigned type, unsigned n) {
    if (type == F32) {
        memcpy(y, data, n * 4);
    } else if (type == F16 || type == BF16) {
        for (unsigned i = 0; i < n; i++)
            y[i] = type == F16 ? half(data + 2*i) : bfloat(data + 2*i);
    } else if (type == Q4_0 || type == Q8_0) {
        for (unsigned i = 0; i < n; i += 32) {
            float d = half(data);
            const uint8_t *raw = data + 2;
            if (type == Q8_0) {
                for (unsigned j = 0; j < 32; j++) y[i+j] = d * (int8_t)raw[j];
                data += 34;
            } else {
                for (unsigned j = 0; j < 16; j++) {
                    y[i+j] = d * ((raw[j] & 15) - 8);
                    y[i+j+16] = d * ((raw[j] >> 4) - 8);
                }
                data += 18;
            }
        }
    } else if (type == Q4_K || type == Q5_K) {
        for (unsigned i = 0; i < n; i += 256) {
            float d = half(data), m = half(data + 2);
            const uint8_t *codes = data + 4;
            const uint8_t *lo = data + (type == Q4_K ? 16 : 48);
            for (unsigned g = 0; g < 8; g++) {
                float factor = d * scale6(codes, g), offset = m * min6(codes, g);
                for (unsigned j = 0; j < 32; j++) {
                    unsigned v = (lo[g/2*32 + j] >> ((g & 1)*4)) & 15;
                    if (type == Q5_K) v |= ((data[16+j] >> g) & 1) << 4;
                    y[i + g*32 + j] = factor * v - offset;
                }
            }
            data += type == Q4_K ? 144 : 176;
        }
    } else if (type == Q6_K) {
        for (unsigned i = 0; i < n; i += 256) {
            float d = half(data + 208);
            for (unsigned g = 0; g < 8; g++) {
                const uint8_t *lo = data + g/4*64 + (g&1)*32;
                const uint8_t *hi = data + 128 + g/4*32;
                const int8_t *scale = (const int8_t *)(data + 192 + g*2);
                for (unsigned j = 0; j < 32; j++) {
                    const int low = (lo[j] >> ((g & 2) * 2)) & 15;
                    const int high = (hi[j] >> ((g & 3) * 2)) & 3;
                    y[i + 32*g + j] = d * scale[j/16] * (low + high*16 - 32);
                }
            }
            data += 210;
        }
    }
}

/* Pack activations once per projection, not once per row. The integer block
   sums let Q4_K subtract its zero point without unpacking 256 weights. */
typedef struct {
    int8_t *codes;
    float *scale;
    int *sums;
} Packed;

static void pack_input(Packed packed, const float *x, unsigned type, unsigned n) {
    if (type != Q8_0 && type != Q4_K && type != Q6_K) return;
    const unsigned block = type == Q8_0 ? 32 : 256;
    for (unsigned b = 0; b < n; b += block) {
        float peak = 0;
        for (unsigned j = 0; j < block; j++) peak = fmaxf(peak, fabsf(x[b+j]));
        float inverse = peak ? 127.0f / peak : 0;
        float d = peak ? 1.0f / inverse : 0;
#ifdef AK_FREESTANDING
        packed.scale[b/block] = (type == Q8_0) ? round_to_half(d) : d;
#else
        packed.scale[b/block] = (type == Q8_0) ? (float)(_Float16)d : d;
#endif
        for (unsigned i = 0; i < block; i += 32) {
            int sum = 0;
            for (unsigned j = 0; j < 32; j++) {
                int value = (int)nearbyintf(x[b+i+j] * inverse);
                packed.codes[b+i+j] = (int8_t)value;
                sum += value;
            }
            packed.sums[(b+i)/32] = sum;
        }
    }
}

static float row_dot(const float *x, const uint8_t *data, unsigned type, unsigned n,
                     Packed packed, float *scratch) {
    if (type == F32) return dot32(x, (const float *)data, n);
    float total = 0;
    if (type == Q8_0) {
        for (unsigned i = 0; i < n; i += 32, data += 34) {
            int acc = dot8((const int8_t *)(data+2), packed.codes+i);
            total += (half(data) * packed.scale[i/32]) * acc;
        }
    } else if (type == Q4_K) {
        for (unsigned i = 0; i < n; i += 256, data += 144) {
            const uint8_t *codes = data+4;
            int positive = 0, offset = 0;
            for (unsigned g = 0; g < 8; g += 2) {
                unsigned b = i/32 + g;
                uint64_t pair = dot4pair(data + 16 + g*16, packed.codes + b*32);
                positive += (int32_t)pair * (int)scale6(codes, g);
                positive += (int32_t)(pair >> 32) * (int)scale6(codes, g+1);
                offset += (int)min6(codes, g) * packed.sums[b];
                offset += (int)min6(codes, g+1) * packed.sums[b+1];
            }
            total += packed.scale[i/256] * (half(data) * positive - half(data+2) * offset);
        }
    } else if (type == Q6_K) {
        for (unsigned i = 0; i < n; i += 256, data += 210) {
            int acc = 0;
            for (unsigned g = 0; g < 8; g++) {
                int8_t codes[32];
                const uint8_t *lo = data + g/4*64 + (g&1)*32;
                const uint8_t *hi = data + 128 + g/4*32;
                const int8_t *scale = (const int8_t *)(data + 192 + g*2);
                const int8_t *activations = packed.codes + i + g*32;
                for (unsigned j = 0; j < 32; j++) {
                    const int low = (lo[j] >> ((g & 2) * 2)) & 15;
                    const int high = (hi[j] >> ((g & 3) * 2)) & 3;
                    codes[j] = (int8_t)(low + high * 16 - 32);
                }
                for (unsigned part = 0; part < 2; part++) {
                    int block_sum = 0;
                    for (unsigned j = part*16; j < (part+1)*16; j++)
                        block_sum += codes[j] * activations[j];
                    acc += scale[part] * block_sum;
                }
            }
            total += packed.scale[i/256] * half(data + 208) * acc;
        }
    } else {
        unpack(scratch, data, type, n);
        total = dot32(x, scratch, n);
    }
    return total;
}
#endif
