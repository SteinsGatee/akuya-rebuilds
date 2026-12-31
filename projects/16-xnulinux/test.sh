#!/bin/sh
set -eu
make client
./client selftest
python3 test_frames.py
./client demo 'postcard 42' | grep -F 'message 42  postcard 42'
if [ -n "${KDIR:-}" ]; then
  make module
fi
