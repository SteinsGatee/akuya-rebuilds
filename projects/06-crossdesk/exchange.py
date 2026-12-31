"""Per-session file transfers, rooted at an explicitly shared directory."""

import os
import secrets
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from urllib.parse import quote

from aiohttp import web


class Exchange:
    def __init__(self, folder):
        self.root = Path(folder).resolve(strict=True)
        if not self.root.is_dir():
            raise ValueError("Choose a folder to share")
        self.token = secrets.token_urlsafe(24)
        self.paused = False

    def resolve(self, name):
        if (
            "\\" in name
            or ":" in name
            or "\x00" in name
            or name.startswith("/")
            or any(part.startswith(".") for part in PurePosixPath(name).parts)
        ):
            raise web.HTTPBadRequest(text="只能使用共享目录下的普通文件")
        path = self.root
        for part in PurePosixPath(name).parts:
            path = path / part
            if path.is_symlink():
                raise web.HTTPForbidden(text="不能通过符号链接访问文件")
        if not path.resolve().is_relative_to(self.root):
            raise web.HTTPForbidden()
        return path

    def validate(self, request):
        expected = "Bearer " + self.token
        if (
            not self.token
            or self.paused
            or not secrets.compare_digest(
                request.headers.get("Authorization", "").encode(), expected.encode()
            )
        ):
            raise web.HTTPForbidden(text="文件共享已暂停或会话已结束")

    async def transfer(self, request):
        self.validate(request)
        path = self.resolve(request.query.get("path", ""))
        if request.method == "GET":
            if not path.exists():
                raise web.HTTPNotFound()
            if path.is_dir():
                children = [
                    p
                    for p in path.iterdir()
                    if not p.name.startswith(".")
                    and not p.is_symlink()
                    and (p.is_dir() or p.is_file())
                ]
                entries = [
                    {
                        "name": p.name,
                        "directory": p.is_dir(),
                        "size": p.stat().st_size if p.is_file() else None,
                    }
                    for p in sorted(children, key=lambda p: (not p.is_dir(), p.name.casefold()))
                ]
                return web.json_response(
                    {"entries": entries}, headers={"Cache-Control": "no-store"}
                )
            if not path.is_file():
                raise web.HTTPForbidden()
            response = web.StreamResponse(
                headers={
                    "Content-Type": "application/octet-stream",
                    "Content-Disposition": "attachment; filename*=UTF-8''" + quote(path.name),
                    "Cache-Control": "no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )
            with path.open("rb") as source:
                response.content_length = os.fstat(source.fileno()).st_size
                await response.prepare(request)
                remaining = response.content_length
                while remaining:
                    if self.paused or not self.token:
                        request.transport.abort()
                        return response
                    chunk = source.read(min(remaining, 128 * 1024))
                    if not chunk:
                        request.transport.abort()
                        return response
                    await response.write(chunk)
                    remaining -= len(chunk)
            await response.write_eof()
            return response
        if path == self.root or path.exists():
            raise web.HTTPConflict(text="已有同名文件，请换一个名称")
        if not path.parent.is_dir():
            raise web.HTTPNotFound(text="上传目录不存在")
        if request.method == "POST":
            path.mkdir()
            return web.json_response({"created": path.name}, status=201)
        if request.method != "PUT":
            raise web.HTTPMethodNotAllowed(request.method, ("GET", "PUT", "POST"))
        with NamedTemporaryFile(dir=path.parent, prefix=".sending-", delete=False) as out:
            temp = Path(out.name)
            try:
                async for data in request.content.iter_chunked(128 * 1024):
                    self.validate(request)
                    out.write(data)
                out.close()
                self.validate(request)
                try:
                    os.link(temp, path)
                except FileExistsError:
                    raise web.HTTPConflict(text="已有同名文件")
            finally:
                out.close()
                temp.unlink(missing_ok=True)
        return web.json_response({"name": path.name, "size": path.stat().st_size}, status=201)
