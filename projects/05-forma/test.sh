#!/bin/sh
set -eu
cargo test --locked
cargo build --locked
python3 test_mcp.py
python3 -m unittest -v test_cad
node test_node.mjs
