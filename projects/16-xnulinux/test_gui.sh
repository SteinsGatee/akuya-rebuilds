#!/bin/sh
set -eu
if [ "${OS:-}" = Windows_NT ]; then
    clang -std=c11 -O2 -D_CRT_SECURE_NO_WARNINGS -Wall -Wextra win_frames.c darwin.c -o client.exe
    python test_gui.py
else
    make client
    if [ "$(uname -s)" = Darwin ] && [ ! -e ../17-wsm/build/DeskNote ]; then
        (cd ../17-wsm && sh examples/build-note.sh)
    fi
    python3 test_gui.py
fi
