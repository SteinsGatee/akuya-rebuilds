#!/bin/sh
set -eu
if [ "${OS:-}" = Windows_NT ]; then
    python -m unittest -v test_wsm
else
    python3 -m unittest -v test_wsm
fi
