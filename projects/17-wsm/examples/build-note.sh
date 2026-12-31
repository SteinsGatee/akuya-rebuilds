#!/bin/sh
set -eu
mkdir -p build
clang -arch arm64 -mmacosx-version-min=14 -O2 -fno-builtin -fno-stack-protector \
    -fno-objc-arc -framework AppKit examples/DeskNote.m -o build/DeskNote
