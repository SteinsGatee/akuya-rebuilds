#!/bin/sh
set -eu
python3 -m unittest -v test_clip test_workflow test_calendar
