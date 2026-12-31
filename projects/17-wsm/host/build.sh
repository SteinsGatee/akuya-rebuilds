#!/bin/sh
set -eu
mkdir -p build
swiftc -O -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -parse-as-library host/SeatHost.swift -o build/seat-host
