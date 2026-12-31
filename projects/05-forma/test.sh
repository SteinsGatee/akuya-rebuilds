#!/bin/sh
set -eu
cargo test --locked
cargo build --locked
python3 test_mcp.py
python3 -m unittest -v test_cad test_modifiers
node test_node.mjs
