#!/bin/sh
set -eu
mkdir -p build
compile_engine() {
    # Keep rounding and reduction order consistent with the SSE2 guest.
    cc -O3 -std=c11 -Wall -Wextra -Werror -ffp-contract=off -fno-math-errno \
       -fno-strict-aliasing -pthread qengine.c "$@" -lm
}
case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)
        nasm -Werror -f elf64 kernels.asm -o build/kernels.o
        compile_engine -DNASM_KERNELS build/kernels.o -o build/qengine
        compile_engine -o build/qengine-c
        ;;
    Darwin-*)
        nasm -Werror -f macho64 kernels.asm -o build/kernels.o
        compile_engine -arch x86_64 -DNASM_KERNELS build/kernels.o -o build/qengine-x86
        compile_engine -o build/qengine
        ;;
    *)
        compile_engine -o build/qengine
        ;;
esac
