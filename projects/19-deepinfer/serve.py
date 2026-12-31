"""Loopback generation service. CPU request preparation overlaps the device worker."""

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from uuid import uuid4

from engine import (
    Engine,
    Request,
    collect,
    configure_model,
    draft_from,
    events,
    flash_flags,
)
from model import MINI, load_model


class Worker:
    def __init__(self, model, batch_size, **settings):
        self.engine = Engine(model, batch_size, **settings)
        self.ready = Event()
        self.stopping = False
        self.thread = Thread(target=self.loop, daemon=True)
        self.thread.start()

    def submit(self, request):
        result = self.engine.submit(request)
        self.ready.set()
        return result

    def loop(self):
        while not self.stopping:
            self.ready.wait()
            self.ready.clear()
            while not self.stopping:
                try:
                    if not self.engine.tick():
                        break
                except Exception as exc:
                    for seq in self.engine.active:
                        seq.request.output.put(exc)
                    self.engine.active.clear()

    def close(self):
        self.stopping = True
        self.ready.set()
        self.thread.join()


def chat_prompt(messages, model):
    if not isinstance(messages, list) or not messages:
        raise ValueError("Expected messages")
    tagged = model.c["model_type"] in ("qwen2", "deepseek_v41_text")
    parts, images = [], []
    for index, item in enumerate(messages):
        if not isinstance(item, dict):
            raise ValueError("Expected a message object")
        role = item.get("role")
        content = item.get("content")
        if isinstance(content, list) and role == "user":
            fragments = []
            for segment in content:
                if not isinstance(segment, dict):
                    raise ValueError("Expected content object")
                if segment.get("type") == "text" and isinstance(segment.get("text"), str):
                    fragments.append(segment["text"])
                elif segment.get("type") == "image_url":
                    url = segment.get("image_url")
                    if (
                        not isinstance(url, dict)
                        or not isinstance(url.get("url"), str)
                        or not url["url"].startswith("data:image/")
                    ):
                        raise ValueError(
                            "Expected a data:image URL, no external requests or server paths"
                        )
                    images.append({"url": url["url"]})
                    fragments.append("<image>")
                else:
                    raise ValueError("Expected text or image_url")
            content = "".join(fragments)
        if not isinstance(content, str):
            raise ValueError("Expected text or a user content array")
        if role == "system" and index == 0:
            parts.append(content)
            continue
        if role not in ("user", "assistant"):
            raise ValueError("Invalid role")
        if tagged:
            tag = "<｜User｜>" if role == "user" else "<｜Assistant｜>"
            suffix = "<｜end▁of▁sentence｜>" if role == "assistant" else ""
            parts.append(tag + content + suffix)
        else:
            parts.append(content)
    if messages[-1].get("role") != "user":
        raise ValueError("Last role must be user")
    return ("".join(parts) + "<｜Assistant｜>" if tagged else parts[-1]), images


class Handler(BaseHTTPRequestHandler):
    @property
    def engine(self):
        return self.server.worker.engine

    def reply(self, status, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        e = self.engine
        if self.path == "/health":
            return self.reply(
                200,
                dict(
                    model=e.model.c["model_type"],
                    active=len(e.active),
                    queued=e.incoming.qsize(),
                    cache_bytes=e.prefixes.used,
                    **e.stats.report(),
                ),
            )
        if self.path == "/v1/models":
            return self.reply(
                200,
                {"object": "list", "data": [{"object": "model", "id": e.model.c["model_type"]}]},
            )
        self.send_error(404)

    def do_POST(self):
        if self.path not in ("/v1/completions", "/v1/chat/completions"):
            self.send_error(404)
            return
        chat = self.path == "/v1/chat/completions"
        try:
            size = int(self.headers.get("Content-Length", 0))
            limit = 8 * 1024**2 if chat and hasattr(self.engine.model, "expand_images") else 256_000
            if not 0 < size <= limit:
                raise ValueError(f"Expected JSON of up to {limit} bytes")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError("Expected an object")
            if "images" in body:
                raise ValueError("Local image paths are CLI-only")
            if chat:
                body["prompt"], body["images"] = chat_prompt(
                    body.pop("messages", None), self.engine.model
                )
            if "prompt" not in body:
                raise ValueError("Missing prompt")
            stream = body.pop("stream", False)
            if type(stream) is not bool:
                raise ValueError("stream must be boolean")
            body.pop("model", None)
            fmt = body.pop("response_format", None)
            if fmt:
                if not isinstance(fmt, dict) or fmt.get("type") != "json_schema":
                    raise ValueError("Expected response_format.type json_schema")
                spec = fmt.get("json_schema")
                if not isinstance(spec, dict) or not isinstance(spec.get("schema"), dict):
                    raise ValueError("Expected response_format.json_schema.schema")
                body["so_args"] = {"schema_type": "json_schema", "schema": spec["schema"]}
            job = self.server.worker.submit(Request(**body))
        except (TypeError, ValueError, OSError) as exc:
            self.reply(400, {"error": str(exc)})
            return
        meta = dict(
            id=("chatcmpl-" if chat else "cmpl-") + uuid4().hex,
            model=self.engine.model.c["model_type"],
            created=int(time.time()),
            object=("chat.completion.chunk" if stream else "chat.completion")
            if chat
            else "text_completion",
        )

        def response(p):
            choice = {"index": 0, "finish_reason": p["finish_reason"]}
            if chat:
                value = {"content": p["text"]}
                if not stream or p["completion_tokens"] == 1:
                    value["role"] = "assistant"
                choice["delta" if stream else "message"] = value
            else:
                choice["text"] = p["text"]
            return {**meta, "choices": [choice]}

        try:
            if stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                try:
                    for part in events(job):
                        self.wfile.write(
                            (
                                "data: " + json.dumps(response(part), ensure_ascii=False) + "\n\n"
                            ).encode()
                        )
                        self.wfile.flush()
                except ValueError as exc:
                    self.wfile.write(("data: " + json.dumps({"error": str(exc)}) + "\n\n").encode())
                self.wfile.write(b"data: [DONE]\n\n")
            else:
                result = collect(job)
                self.reply(
                    200,
                    {
                        **response(result),
                        "usage": {
                            "prompt_tokens": result["prompt_tokens"],
                            "completion_tokens": result["completion_tokens"],
                            "total_tokens": result["prompt_tokens"] + result["completion_tokens"],
                        },
                    },
                )
        except ValueError as exc:
            self.reply(422, {"error": str(exc)})
        except (BrokenPipeError, ConnectionResetError):
            job.cancelled = True


def create_server(model, port, batch_size, **settings):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.worker = Worker(model, batch_size, **settings)
    return server


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model", default=MINI)
    p.add_argument("--port", type=int, default=8031)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--device", choices=["numpy", "cpu", "mps", "cuda"], default="numpy")
    p.add_argument("--cache-mb", type=int, default=32)
    p.add_argument("--chunk", type=int, default=64)
    p.add_argument("--draft-corpus", type=argparse.FileType("r", encoding="utf-8"))
    p.add_argument("--draft-weights")
    p.add_argument("--dspark", action="store_true")
    flash_flags(p)
    args = p.parse_args()
    model = load_model(args.model, args.device)
    configure_model(args, model)
    draft = draft_from(args, model)
    server = create_server(
        model, args.port, args.batch, cache_mb=args.cache_mb, chunk=args.chunk, draft=draft
    )
    print(f"http://127.0.0.1:{server.server_port}/v1/completions", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.worker.close()
        server.server_close()
