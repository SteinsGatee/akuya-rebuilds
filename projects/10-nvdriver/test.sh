#!/bin/sh
set -eu
python3 -m unittest -v test_nvprobe
make all
./build/check
./build/workload
if [ "$(uname -s)" = Darwin ]; then
    if ./build/workload --metal; then
        ./build/check --metal
    else
        code=$?
        if [ "$code" -ne 77 ]; then exit "$code"; fi
    fi
fi
ptxas=$(python3 - <<'PY'
from pathlib import Path
from sysconfig import get_path
from shutil import which
path = Path(get_path('purelib')) / 'nvidia/cuda_nvcc/bin/ptxas'
print(path if path.is_file() else which('ptxas') or '')
PY
)
if [ -n "$ptxas" ]; then
    "$ptxas" -arch=sm_80 examples/saxpy.ptx -o build/saxpy.cubin
    "$ptxas" -arch=sm_80 examples/matrix.ptx -o build/matrix.cubin
    echo "Both PTX programs assembled for sm_80"
fi
if [ -n "${KDIR:-}" ]; then
    make module
fi
