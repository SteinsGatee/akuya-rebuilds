#!/bin/sh
set -eu
python3 -m unittest -v test_stitch
node --test pipeline.test.mjs
