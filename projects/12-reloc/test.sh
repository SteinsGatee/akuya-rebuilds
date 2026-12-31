#!/bin/sh
set -eu
swift build
"$(swift build --show-bin-path)/RouteChecks"
bin="$(swift build --show-bin-path)/routecast"
"$bin" examples/walk.gpx --rate 1000 | "$bin" --verify | grep '^22 '
if "$bin" examples/walk.gpx --rate 0 2>/dev/null; then exit 1; fi
python3 tests_cli.py "$bin"

if [ "$(uname -s)" = Darwin ]; then
    # SwiftUI and Core Location are supplied by the macOS SDK.
    output=$(swift build --show-bin-path)
    compile_demo() {
        swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx13.0" \
            -I "$output/Modules" "$output"/RouteKit.build/*.swift.o "$@"
    }
    compile_demo App/Playback.swift Tests/PlaybackChecks.swift -o .build/PlaybackChecks
    .build/PlaybackChecks
    compile_demo App/Workspace.swift Tests/WorkspaceChecks.swift -o .build/WorkspaceChecks
    .build/WorkspaceChecks
    compile_demo App/*.swift -o .build/RouteCastDemo
    plutil -lint App/Info.plist App/RouteCast.xcodeproj/project.pbxproj
fi
