#!/bin/sh
set -eu
cargo test --locked
cargo build --locked
python3 test_mcp.py
