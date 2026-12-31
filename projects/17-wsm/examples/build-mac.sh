#!/bin/sh
set -eu
mkdir -p build/Note.app/Contents/MacOS
clang -arch arm64 -mmacosx-version-min=13 -O2 -fno-stack-protector -fno-builtin examples/basket.c -o build/basket
clang -arch arm64 -mmacosx-version-min=13 -O2 -fno-stack-protector -fno-builtin -framework CoreFoundation examples/note.c -o build/Note.app/Contents/MacOS/Note
cp examples/Info.plist build/Note.app/Contents/Info.plist
