#!/bin/sh
set -eu
python3 -m unittest -v test_ferry test_project test_languages test_contracts
