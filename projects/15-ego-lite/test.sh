#!/bin/sh
set -eu
node --test --test-concurrency=1 test.mjs extended.test.mjs
