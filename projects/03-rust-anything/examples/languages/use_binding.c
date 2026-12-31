/* Compile with the generated ferry.h and libferry library for Pick.swift. */
#include "ferry.h"
#include <inttypes.h>
#include <stdio.h>

int main(void) {
    const int64_t input[] = {13, 6};
    int64_t boxes = 0;
    if (ferry_pick(input, 2, &boxes) != 0) return 1;
    printf("%" PRId64 "\n", boxes);
    return boxes != 3;
}
