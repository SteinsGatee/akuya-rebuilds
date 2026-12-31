#!/bin/sh
set -eu
sh build.sh
python3 -m unittest -v test_decoder test_boot
