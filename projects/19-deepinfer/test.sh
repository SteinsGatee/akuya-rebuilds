#!/bin/sh
set -eu
python3 -m unittest -v test_engine test_scheduler test_flash test_vision41
