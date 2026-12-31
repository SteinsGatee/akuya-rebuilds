"""Generate inputs only. Golden values always come from the installed library."""

import itertools
import json
import math
import random
import sys


def emit(name, args):
    print(json.dumps({"function": name, "args": args}, ensure_ascii=False, allow_nan=False))


def colors(fresh):
    rng = random.Random(20261231)
    scale = (0.0, 1 / 255, 0.125, 1 / 3, 0.5, 2 / 3, 0.875, 254 / 255, math.nextafter(1.0, 0.0), 1.0)
    hue = sorted({x for n in range(7) for x in (n / 6, math.nextafter(n / 6, 0), math.nextafter(n / 6, 1))})
    chroma = (-1.0, -0.596, -0.522, -0.25, -0.001, 0.0, 0.001, 0.25, 0.522, 0.596, 1.0)
    for name in ("rgb_to_hls", "hls_to_rgb", "rgb_to_hsv", "hsv_to_rgb", "rgb_to_yiq", "yiq_to_rgb"):
        if fresh:
            for _ in range(257):
                floor = -1 if name == "yiq_to_rgb" else 0
                emit(name, [rng.random(), rng.uniform(floor, 1), rng.uniform(floor, 1)])
        elif name in ("hls_to_rgb", "hsv_to_rgb"):
            for args in itertools.product(hue, scale, scale):
                emit(name, args)
        elif name == "yiq_to_rgb":
            for args in itertools.product(scale, chroma, chroma):
                emit(name, args)
        else:
            for args in itertools.product(scale, repeat=3):
                emit(name, args)


def paths(fresh):
    rng = random.Random(20260117)
    nouns = ["", ".", "..", "bin", "..txt", "文档", "a b", "café", "file.tar.gz"]
    if fresh:
        for i in range(257):
            parts = [rng.choice(nouns) for _ in range(rng.randint(1, 7))]
            parts.insert(rng.randrange(len(parts) + 1), f"case-{i}")
            path = rng.choice(["/", "//", ""]).join(parts)
            for name in ("Base", "Clean", "Dir", "Ext", "IsAbs", "Split"):
                emit(name, [path])
            emit("Join", parts)
            pattern = rng.choice(["*", "?", "[^0-9]", "[a-z]*", "??", "[0-9]", "[\\-]", "[", "a\\"]) + f"/{i}"
            emit("Match", [pattern, rng.choice(["a", "a-b", "-", "5", "β", "🎏", "/"]) + f"/{i}"])
        return
    names = {
        "",
        "/",
        "//",
        "///////",
        "\\a\\b.txt",
        "/\\",
        "/⋯/ß/",
        "a\nb",
        "a\tb",
        "a\x00b",
        "C:/dir/file",
        "//.././a//b/../..",
        "/a/../../escape",
        "/🚉/北京/东门.站",
        "./.env",
        "...",
        "..",
        ".",
    }
    for a, b, c in itertools.product(nouns, repeat=3):
        names.add("/".join((a, b, c)))
        names.add("/" + a + "//" + b + "/" + c + "/")
    for name in ("Base", "Clean", "Dir", "Ext", "IsAbs", "Split"):
        for value in sorted(names):
            emit(name, [value])
    emit("Join", [])
    for n in (1, 2, 3):
        for parts in itertools.product(nouns + ["/leaf", "/", "folder/"], repeat=n):
            emit("Join", parts)
    patterns = [
        "",
        "*",
        "**",
        "?",
        "??",
        "a*",
        "a?",
        "*/b",
        "*/*",
        "a/**/b",
        "a*b*c",
        "a/*/b",
        "[a-z]",
        "[0-9a-z]",
        "[^a]",
        "[a-z]*",
        "[z-a]",
        "[/]",
        "[^/]",
        "[\\-]",
        "[\\]]",
        "a[bc]",
        "[京-鿿]",
        "文?",
        "*站",
        "*?",
        "*??",
        "*???",
        "*????",
        "*??β",
        "*??/β",
        "a*??",
        "?*?",
        "??*",
        "*.*",
        "?.txt",
        "\\*",
        r"\?",
        "\\/",
        "\\\\",
        "[",
        "[]",
        "[^]",
        "[a-]",
        "[-a]",
        "[a-b-c]",
        "[a",
        "abc[",
        "a\\",
        "z\\",
        "*[]",
        ".?",
        "a?b",
        "*/?",
        "[[]",
        "[\\[]",
        "*β*",
    ]
    targets = [
        "",
        "a",
        "b",
        "ab",
        "abc",
        "a/b",
        "a//b",
        "a/b/c",
        "a/字/b",
        "a/文/b",
        "A",
        "Z",
        "3",
        "z",
        "/",
        ".",
        "..",
        "-",
        "[",
        "]",
        "*",
        "?",
        "\\",
        "a.txt",
        "话.txt",
        "京",
        "文档",
        "东门站",
        "β",
        "🎏",
        "a🎏b",
        "aβb",
        "a\nb",
        "a\x00b",
        "../b",
        "..//file",
        "café",
        "京β",
        "京/β",
        "🎏β",
        "a京",
        "a🎏",
        "�",
        "a�",
    ]
    for pair in itertools.product(patterns, targets):
        emit("Match", pair)


if __name__ == "__main__":
    family, mode = sys.argv[1:]
    if mode not in ("grid", "fresh"):
        raise ValueError(mode)
    {"colorsys": colors, "path": paths}[family](mode == "fresh")
