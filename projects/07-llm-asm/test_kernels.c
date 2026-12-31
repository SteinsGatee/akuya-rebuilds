/* Cross-check each packed path against explicit scalar arithmetic. */
#include <stdio.h>
#include <stdlib.h>
#include "quant.h"

static uint32_t state = 1;
static unsigned next_byte(void) {
    state = state * 1664525u + 1013904223u;
    return state >> 24;
}

int main(void) {
    /* A linear sum loses the second element. The SSE2 reduction cancels
       opposite lanes first, including any scalar tail added to lane zero. */
    const float cancel[] = {0x1p30f, 1, -0x1p30f, 1, 3, 4, 5, 1};
    const float ones[] = {1, 1, 1, 1, 1, 1, 1, 1};
    if (dot32(cancel, ones, 4) != 2 || dot32(cancel, ones, 7) != 2 ||
        dot32(cancel, ones, 8) != 7) return 1;
    float x[512], weights[512], scratch[512], y[512], scales[16];
    int sums[16];
    int8_t bytes[512];
    uint8_t raw[2048];
    Packed packed = {bytes, scales, sums};
    const unsigned formats[] = {F32, F16, BF16, Q4_0, Q8_0, Q4_K, Q5_K, Q6_K};
    const _Float16 half_scale = 0.0009765625;
    for (unsigned trial=0; trial<64; trial++) {
        for (unsigned i=0; i<512; i++) {
            x[i] = trial ? ((int)next_byte() - 128) / 128.0f : 0;
            y[i] = x[i];
        }
        axpy(y, x, 509, -0.5f);
        for (unsigned i=0; i<512; i++) if (y[i] != (i<509 ? x[i]*0.5f : x[i])) return 1;
        for (unsigned j=0; j<sizeof(formats)/sizeof(formats[0]); j++) {
            unsigned type = formats[j];
            for (unsigned i=0; i<sizeof(raw); i++) raw[i] = next_byte();
            if (type==F32) memcpy(raw, x, sizeof(x));
            if (type==F16 || type==BF16)
                for (unsigned i=0;i<512;i++) memcpy(raw+2*i, &half_scale, 2);
            if (type==Q4_0 || type==Q8_0)
                for (unsigned i=0;i<16;i++) memcpy(raw+i*row_size(type,32), &half_scale, 2);
            if (type==Q4_K || type==Q5_K)
                for (unsigned i=0;i<2;i++)
                    for (unsigned k=0;k<2;k++) memcpy(raw+i*row_size(type,256)+2*k,&half_scale,2);
            if (type==Q6_K)
                for (unsigned i=0;i<2;i++) memcpy(raw+210*i+208,&half_scale,2);
            pack_input(packed, x, type, 512);
            unpack(weights, raw, type, 512);
            double expected = 0;
            unsigned group = type == Q8_0 ? 32 : (type==Q4_K || type==Q6_K ? 256 : 0);
            for (unsigned i=0; i<512; i++)
                expected += weights[i] * (group ? bytes[i]*scales[i/group] : x[i]);
            float actual = row_dot(x, raw, type, 512, packed, scratch);
            if (!isfinite(actual) || fabs(actual-expected)>0.0001 + 0.00001*fabs(expected)) {
                fprintf(stderr, "type %u: %.8f vs %.8f\n", type, actual, expected);
                return 1;
            }
        }
    }
    puts("512 matrix-row checks, including packed signed Q4_K/Q8_0 dot products");
    return 0;
}
