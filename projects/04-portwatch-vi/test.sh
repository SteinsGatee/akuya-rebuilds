#!/bin/sh
set -eu
npm run build
node --test --test-concurrency=1 tests.mjs tests-extra.mjs
