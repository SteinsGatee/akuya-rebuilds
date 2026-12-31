#!/bin/sh
set -eu
npm run build
node test.mjs
