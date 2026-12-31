#!/bin/sh
set -eu
swift build
"$(swift build --show-bin-path)/RouteChecks"
bin="$(swift build --show-bin-path)/routecast"
"$bin" examples/walk.gpx --rate 1000 | "$bin" --verify | grep '^22 '
if "$bin" examples/walk.gpx --rate 0 2>/dev/null; then exit 1; fi
python3 tests_cli.py "$bin"
