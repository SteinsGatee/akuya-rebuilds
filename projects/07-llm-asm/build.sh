#!/bin/sh
set -eu
python3 train.py "$@"
nasm -Werror -f bin linux.asm -o build/forecast
chmod +x build/forecast
nasm -Werror -f bin bios.asm -o build/forecast.img
