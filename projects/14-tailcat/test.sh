#!/bin/sh
set -eu
go test -count=1 -v -timeout 60s ./...
python3 cli_test.py
