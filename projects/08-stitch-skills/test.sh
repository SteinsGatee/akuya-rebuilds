#!/bin/sh
set -eu
python3 -m unittest -v test_stitch test_workflow
node --test --test-concurrency=1 pipeline.test.mjs workflow.test.mjs
