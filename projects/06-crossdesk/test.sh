#!/bin/sh
set -eu
npm run build
python3 -m unittest -v test_share test_session
node test_browser.mjs
node test_live.mjs
node test_wall.mjs
