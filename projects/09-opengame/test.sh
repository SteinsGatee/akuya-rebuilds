#!/bin/sh
set -eu
npm run build
node test.mjs
node playtest.mjs
node test_projects.mjs
node test_flight.mjs
