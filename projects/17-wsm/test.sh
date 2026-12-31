#!/bin/sh
set -eu
if [ "${OS:-}" = Windows_NT ]; then
    python -m unittest -v test_wsm test_bridge
else
    if [ "$(uname -s)" = Darwin ]; then
        sh host/build.sh
    fi
    python3 -m unittest -v test_wsm test_bridge
fi
