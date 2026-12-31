"""Boot a disposable iPhone and run the app's user-facing replay in XCTest."""

import json
import re
import subprocess
import tempfile


def simctl(*args):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True).strip()


def simulator():
    # Choose a runtime and device type that are already paired in this installation.
    choices = []
    for runtime, devices in json.loads(simctl("list", "devices", "available", "--json"))[
        "devices"
    ].items():
        version = re.search(r"\.iOS-(\d+)-(\d+)", runtime)
        if not version or int(version[1]) < 16:
            continue
        for device in devices:
            if device["name"].startswith("iPhone"):
                choices.append(
                    (
                        tuple(map(int, version.groups())),
                        device["name"],
                        device["deviceTypeIdentifier"],
                        runtime,
                    )
                )
    if not choices:
        raise RuntimeError(
            "Install an iOS 16 or later simulator runtime with an iPhone device first"
        )
    _, name, kind, runtime = max(choices)
    print(f"Temporary simulator: {name}, {runtime}", flush=True)
    return simctl("create", "RouteCast UI checks", kind, runtime)


if __name__ == "__main__":
    device = simulator()
    try:
        with tempfile.TemporaryDirectory() as output:
            subprocess.run(
                [
                    "xcodebuild",
                    "test",
                    "-project",
                    "App/RouteCast.xcodeproj",
                    "-scheme",
                    "RouteCastDemo",
                    "-configuration",
                    "Debug",
                    "-destination",
                    f"platform=iOS Simulator,id={device}",
                    "-parallel-testing-enabled",
                    "NO",
                    "-derivedDataPath",
                    output,
                    "-only-testing:RouteCastUITests",
                ],
                check=True,
            )
    finally:
        simctl("delete", device)
