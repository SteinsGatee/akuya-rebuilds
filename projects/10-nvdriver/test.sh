#!/bin/sh
set -eu
python3 -m unittest -v test_nvprobe
if [ -n "${KDIR:-}" ]; then
  make module
fi
