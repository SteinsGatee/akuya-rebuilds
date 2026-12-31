#!/bin/sh
set -eu
npm run build
python3 -m unittest -v test_share
node test_browser.mjs
