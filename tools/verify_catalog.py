"""Check that both indexes lead to twenty usable project folders."""

import re
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
projects = sorted(p for p in (ROOT / "projects").iterdir() if p.is_dir())
assert [p.name[:3] for p in projects] == [f"{i:02d}-" for i in range(1, 21)]
docs = [ROOT / "README.md", ROOT / "README.en.md", ROOT / "docs/2026-12-31-周榜重写/验证.md"]
for index in docs:
    content = index.read_text()
    for project in projects:
        assert f"projects/{project.name})" in content, (index, project.name)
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
    assert len([n for n in names if n.endswith(".html")]) == 104
    assert len([n for n in names if n.startswith("games/")]) == 100
print(
    f"{len(projects)} projects, {len(docs)} guides, {count} local links and the offline archive verified"
)
