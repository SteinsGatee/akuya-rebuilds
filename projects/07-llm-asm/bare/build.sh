#!/bin/sh
set -eu
mkdir -p build
nasm -Werror -f elf64 kernels.asm -o build/bare-kernels.o
nasm -Werror -f elf64 bare/math.asm -o build/bare-math.o
case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)
        set -- cc
        linker=ld
        ;;
    *)
        set -- clang --target=x86_64-none-elf
        linker=ld.lld
        ;;
esac
"$@" -std=c11 -O3 -Wall -Wextra -Werror -ffreestanding -fno-builtin -fno-stack-protector \
    -m64 -msse2 -mno-red-zone -fno-asynchronous-unwind-tables -fno-pic -fno-pie \
    -DAK_FREESTANDING -DNASM_KERNELS -c bare/kernel.c -o build/guest.o
"$linker" -m elf_x86_64 --oformat=binary -T bare/link.ld -o build/freestanding.bin \
    build/guest.o build/bare-kernels.o build/bare-math.o
nasm -Werror -f bin bare/entry.asm -o build/qwen.mb
