#!/bin/sh
set -eu
cd "$(dirname "$0")"
swift build
output=$(swift build --show-bin-path)
mkdir -p .build/RouteCastDemo.app/Contents/MacOS .build/RouteCastDemo.app/Contents/Resources
swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx13.0" \
  -I "$output/Modules" "$output"/RouteKit.build/*.swift.o App/*.swift \
  -o .build/RouteCastDemo.app/Contents/MacOS/RouteCastDemo
cp examples/walk.gpx .build/RouteCastDemo.app/Contents/Resources/walk.gpx
cp App/Info.plist .build/RouteCastDemo.app/Contents/Info.plist
info=.build/RouteCastDemo.app/Contents/Info.plist
plutil -insert CFBundleName -string RouteCast "$info"
plutil -insert CFBundleExecutable -string RouteCastDemo "$info"
plutil -insert CFBundleIdentifier -string io.akuya.routecast.demo "$info"
plutil -insert CFBundlePackageType -string APPL "$info"
plutil -insert CFBundleVersion -string 2 "$info"
plutil -insert CFBundleShortVersionString -string 2.0 "$info"
plutil -insert LSMinimumSystemVersion -string 13.0 "$info"
codesign --force --sign - .build/RouteCastDemo.app
codesign --verify .build/RouteCastDemo.app
echo "可在本机打开 .build/RouteCastDemo.app"
