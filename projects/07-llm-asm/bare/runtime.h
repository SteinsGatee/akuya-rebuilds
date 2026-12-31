#ifndef AK_BARE_RUNTIME
#define AK_BARE_RUNTIME
#include <stddef.h>
#include <stdint.h>

void *memcpy(void *dest, const void *src, size_t count);
void *memset(void *dest, int value, size_t count);
int memcmp(const void *a, const void *b, size_t count);

#define INFINITY __builtin_inff()
// PE32+ entry points use the Microsoft ABI; our NASM routines always use SysV.
#ifdef AK_EFI
#define AK_ASM __attribute__((sysv_abi))
#else
#define AK_ASM
#endif
extern AK_ASM double ak_sin(double), ak_cos(double), ak_pow(double, double);
extern AK_ASM float ak_exp(float), ak_round(float), ak_sqrt(float);
#define sin ak_sin
#define cos ak_cos
#define pow ak_pow
#define expf ak_exp
#define nearbyintf ak_round
#define sqrtf ak_sqrt
static inline float fmaxf(float a,float b) { return a>b ? a : b; }
static inline float fabsf(float x) { return x<0 ? -x : x; }

/* The guest requires only SSE2. Handle FP16 scales without F16C or compiler
   runtime helpers. Round positive Q8 activation scales to nearest-even. */
static inline float expand_half(unsigned word) {
    unsigned value = word & 0x7fff;
    if (value < 1024) return (word & 0x8000 ? -1.0f : 1.0f) * (float)value * 0x1p-24f;
    uint32_t exponent = value >= 0x7c00 ? 0x70000000 : 0x38000000;
    union { uint32_t u; float f; } bits = { .u =
        ((word & 0x8000) << 16) | (exponent + (value << 13)) };
    return bits.f;
}

static inline float round_to_half(float x) {
    if (x < 0x1p-14f) return ak_round(x * 0x1p24f) * 0x1p-24f;
    if (x >= 65520) return INFINITY;
    union { uint32_t u; float f; } bits = {.f=x};
    bits.u = (bits.u + 4095 + ((bits.u >> 13) & 1)) & ~8191u;
    return bits.f;
}
#endif
