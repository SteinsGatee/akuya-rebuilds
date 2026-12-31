#!/bin/sh
set -eu
python3 -m unittest -v test_gateway test_protocols test_team
