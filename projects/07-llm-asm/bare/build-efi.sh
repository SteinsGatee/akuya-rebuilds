#!/bin/sh
set -eu
mkdir -p build
nasm -Werror -f win64 kernels.asm -o build/efi-kernels.obj
nasm -Werror -f win64 bare/math.asm -o build/efi-math.obj
clang --target=x86_64-pc-windows-msvc -std=c11 -O3 -Wall -Wextra -Werror \
  -ffreestanding -fno-builtin -fno-stack-protector -mno-stack-arg-probe \
  -mno-red-zone -msse2 -DAK_FREESTANDING -DAK_EFI -DNASM_KERNELS \
  -c bare/kernel.c -o build/efi-main.obj
lld-link /subsystem:efi_application /entry:efi_main /nodefaultlib /machine:x64 \
  /out:build/BOOTX64.EFI build/efi-main.obj build/efi-kernels.obj build/efi-math.obj
