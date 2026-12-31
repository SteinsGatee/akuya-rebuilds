"""Check that both indexes lead to twenty usable project folders."""

import base64
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
projects = sorted(p for p in (ROOT / "projects").iterdir() if p.is_dir())
assert [p.name[:3] for p in projects] == [f"{i:02d}-" for i in range(1, 21)]
docs = [ROOT / "README.md", ROOT / "README.en.md", ROOT / "docs/2026-12-31-周榜重写/验证.md"]
comparison = ROOT / "docs/2026-12-31-原版功能对照"
docs.append(comparison / "README.md")
for index in docs:
    content = index.read_text()
    for project in projects:
        assert f"projects/{project.name})" in content, (index, project.name)
docs.append(comparison / "硬件验收.md")
for project in projects:
    assert (project / "test.sh").stat().st_size > 0, project
    docs.append(project / "README.md")

count = 0
for doc in docs:
    for dest in re.findall(r"\]\(([^)\s]+)\)", doc.read_text()):
        link = urlsplit(dest)
        if link.scheme or not link.path:
            continue
        target = (doc.parent / unquote(link.path)).resolve()
        assert target.is_relative_to(ROOT) and target.exists(), (doc, dest)
        count += 1

with ZipFile(ROOT / "examples/try-it.zip") as archive:
    assert archive.testzip() is None
    names = archive.namelist()
    cad = archive.read("05-Cutplane.html")
    modules = re.findall(rb"base64,(AGFzbQ[A-Za-z0-9+/=]+)", cad)
    assert len(modules) == 1, "Expected the embedded CAD kernel"
    binary = base64.b64decode(modules[0], validate=True)
    assert binary.startswith(b"\0asm")
    assert not re.search(
        rb"(/Users/|/private/var/|[A-Za-z]:[\\/]Users[\\/]|/home/[^/]+/\.cargo/)", binary
    ), "Build path in embedded WASM"
    terms = archive.read("THIRD-PARTY.txt")
    assert b"crates.io/crates/i_overlay/" in terms and b"crates.io/crates/earcutr/" in terms
    assert len([n for n in names if n.endswith(".html")]) == 105
    assert len([n for n in names if n.startswith("games/")]) == 100
print(
    f"{len(projects)} projects, {len(docs)} guides, {count} local links and the offline archive verified"
)
