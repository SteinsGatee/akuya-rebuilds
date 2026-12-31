#!/bin/sh
set -eu
sh build.sh
python3 -m unittest -v test_decoder test_boot
sh build-qwen.sh
case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) cc -O2 -DNASM_KERNELS test_kernels.c build/kernels.o -lm -o build/test-kernels ;;
    *) cc -O2 test_kernels.c -lm -o build/test-kernels ;;
esac
./build/test-kernels
python3 -m unittest -v test_qwen
if [ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || \
    { command -v clang >/dev/null && command -v ld.lld >/dev/null; }; then
    sh bare/build.sh
    if command -v clang >/dev/null && command -v lld-link >/dev/null; then
        sh bare/build-efi.sh
    fi
    python3 tinygg.py
    python3 -m unittest -v test_bare
else
    echo 'Multiboot build skipped. Cross-compiling x86-64 requires Clang and ld.lld.'
fi
