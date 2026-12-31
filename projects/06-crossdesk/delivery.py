"""Opt-in practice inbox and one local staging file per operator selection."""

import asyncio
import contextlib
import os
import secrets
import tempfile
import unicodedata
from pathlib import Path

CHUNK = 64 * 1024
LIMIT = 128 * 1024 * 1024


def manifest(records):
    if not isinstance(records, list) or not 1 <= len(records) <= 16:
        raise ValueError("一次请选择 1–16 个文件")
    names, files = set(), []
    for record in records:
        if not isinstance(record, dict):
            raise ValueError("文件信息无效")
        name, size = record.get("name"), record.get("size")
        if (
            not isinstance(name, str)
            or not name.strip()
            or name.startswith(".")
            or len(name.encode()) > 240
            or any(c in name for c in "/\\:")
            or any(unicodedata.category(c) in {"Cc", "Cf"} for c in name)
        ):
            raise ValueError("请选择普通文件，名称不能含路径、隐藏前缀或控制字符")
        key = unicodedata.normalize("NFC", name).casefold()
        if key in names:
            raise ValueError("同一批文件不能重名")
        if type(size) is not int or size < 0:
            raise ValueError("文件大小无效")
        names.add(key)
        files.append({"name": name, "size": size})
    if sum(f["size"] for f in files) > LIMIT:
        raise ValueError("每批合计最多 128 MiB")
    return files


class Inbox:
    """The local host must approve the exact file list before a staging directory exists."""

    def __init__(self, root, ws):
        self.root = Path(root).resolve(strict=True)
        self.ws = ws
        self.serial = 0
        self.pending = False
        self.staging = None
        self.offset = 0

    async def report(self, phase, text=""):
        await self.ws.send_json(
            {
                "state": "delivery",
                "id": self.serial,
                "phase": phase,
                "received": self.offset,
                "text": text,
            }
        )

    async def offer(self, serial, records):
        if self.pending or type(serial) is not int or not self.serial < serial <= 0xFFFFFFFF:
            raise ValueError("已有待处理的收件请求或编号无效")
        self.serial = serial
        self.offset = 0
        try:
            self.files = manifest(records)
        except ValueError as exc:
            await self.report("failed", str(exc))
            return
        self.pending = True
        self.index = self.written = 0
        print(f"收件请求 {serial} · 保存至 {self.root}", flush=True)
        for entry in self.files:
            print(f"  {entry['name']}  {entry['size']} 字节", flush=True)
        print(f"输入 y {serial} 接收，n {serial} 拒绝或中止。未确认不会写入。", flush=True)
        await self.report("waiting")

    def clear(self):
        self.pending = False
        if self.staging:
            self.staging.cleanup()
            self.staging = None

    async def stop(self, phase, reason):
        if self.pending:
            self.clear()
            await self.report(phase, reason)

    async def answer(self, cmd):
        if not self.pending:
            return
        if cmd == f"n {self.serial}":
            await self.stop("rejected", "主机拒绝或中止了本批文件")
        elif cmd == f"y {self.serial}" and not self.staging:
            try:
                self.staging = tempfile.TemporaryDirectory(prefix=".receiving-", dir=self.root)
                for entry in self.files:
                    (Path(self.staging.name) / entry["name"]).touch(exist_ok=False)
                await self.advance(b"")
            except OSError:
                await self.stop("failed", "主机无法准备收件目录")

    async def advance(self, payload):
        if not self.pending or not self.staging:
            return
        folder = Path(self.staging.name)
        try:
            while self.index < len(self.files):
                entry = self.files[self.index]
                left = entry["size"] - self.written
                if left and not payload:
                    break
                if left:
                    block, payload = payload[:left], payload[left:]
                    with (folder / entry["name"]).open("ab") as item:
                        item.write(block)
                    self.written += len(block)
                    self.offset += len(block)
                if self.written == entry["size"]:
                    self.written = 0
                    self.index += 1
            if payload:
                await self.stop("failed", "文件内容超过已确认的大小")
            elif self.index == len(self.files):
                dest = self.root / ("收件-" + secrets.token_hex(5))
                os.rename(folder, dest)
                self.clear()
                print("本批已保存至", dest, flush=True)
                await self.report("done", dest.name)
            else:
                await self.report("sending" if self.offset else "accepted")
        except OSError:
            await self.stop("failed", "无法写入主机收件目录")


class Delivery:
    """Collect browser-picked bytes locally, then offer the batch to each chosen practice host."""

    def __init__(self, serial, files, destinations, ws):
        self.serial = serial
        self.files = manifest(files)
        self.size = sum(f["size"] for f in self.files)
        self.destinations = destinations
        self.ws = ws
        self.local = tempfile.TemporaryFile()
        self.received = 0
        self.tasks = {}
        self.finished = False

    async def progress(self, desk, phase, amount=0, text=""):
        if not self.ws.closed:
            await self.ws.send_json(
                {
                    "state": "progress",
                    "id": self.serial,
                    "desk": desk,
                    "phase": phase,
                    "received": amount,
                    "total": self.size,
                    "text": text,
                }
            )

    async def collect(self, chunk=b""):
        if self.finished or self.tasks:
            return
        if len(chunk) > CHUNK or self.received + len(chunk) > self.size:
            await self.close()
            raise ValueError("本地文件超过声明的大小")
        self.local.write(chunk)
        self.received += len(chunk)
        if self.received != self.size:
            await self.ws.send_json(
                {
                    "state": "read-more",
                    "id": self.serial,
                    "received": self.received,
                    "limit": CHUNK,
                }
            )
            return
        self.local.flush()
        for index, desk in self.destinations.items():
            self.tasks[index] = asyncio.create_task(self.send(index, desk))

    async def send(self, index, desk):
        amount = 0
        try:
            if not desk.available_inbox:
                raise ValueError("这台设备未开放练习收件")
            await self.progress(index, "waiting")
            await desk.ws.send_json(
                {"kind": "delivery-offer", "id": self.serial, "files": self.files}
            )
            while True:
                reply = await desk.receipts.get()
                if reply is None:
                    raise ConnectionError("主机已断开")
                if reply.get("id") != self.serial:
                    continue
                phase = reply["phase"]
                # Never send content based on a requested path or an arbitrary byte offset.
                if reply.get("received") != amount:
                    if phase not in ("cancelled", "rejected", "failed"):
                        raise ValueError("收件进度不匹配")
                if phase in ("rejected", "failed", "cancelled", "done"):
                    if phase == "done" and amount != self.size:
                        raise ValueError("主机未收到全部文件")
                    await self.progress(
                        index, phase, reply.get("received", 0), reply.get("text", "")
                    )
                    break
                if phase == "waiting":
                    continue
                if phase not in ("accepted", "sending") or amount >= self.size:
                    raise ValueError("收件状态无效")
                await self.progress(index, "sending", amount)
                self.local.seek(amount)
                data = self.local.read(CHUNK)
                amount += len(data)
                await desk.ws.send_bytes(self.serial.to_bytes(4, "big") + data)
        except asyncio.CancelledError:
            if not desk.closed:
                with contextlib.suppress(ConnectionError):
                    await desk.ws.send_json({"kind": "delivery-cancel", "id": self.serial})
            raise
        except (ValueError, ConnectionError, KeyError, TypeError, RuntimeError) as exc:
            await self.progress(index, "failed", amount, str(exc))
        finally:
            self.tasks.pop(index, None)
            if not self.tasks:
                self.local.close()
                self.finished = True

    async def cancel(self, index):
        task = self.tasks.get(index)
        if task and not task.done():
            await self.destinations[index].ws.send_json(
                {"kind": "delivery-cancel", "id": self.serial}
            )

    async def close(self):
        tasks = list(self.tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self.local.close()
        self.finished = True
