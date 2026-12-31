#!/bin/sh
set -eu
npm run build
node test.mjs
node test_story.mjs
