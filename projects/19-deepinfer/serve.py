"""Loopback completions server. A single worker owns all mutable model state."""

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from uuid import uuid4

from engine import Engine, Request, collect, events
from model import MINI, Model


class Worker:
    def __init__(self, model, batch_size):
        self.engine = Engine(model, batch_size)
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
                    for job in self.engine.active:
                        job.request.output.put(exc)
                    self.engine.active.clear()

    def close(self):
        self.stopping = True
        self.ready.set()
        self.thread.join()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        engine = self.server.worker.engine
        if self.path == "/health":
            return self.reply(
                200,
                dict(
                    model=engine.model.c["model_type"],
                    active=len(engine.active),
                    queued=engine.incoming.qsize(),
                    peak_batch=engine.max_active,
                ),
            )
        self.send_error(404)

    def do_POST(self):
        if self.path != "/v1/completions":
            self.send_error(404)
            return
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 256_000:
                raise ValueError("Expected a JSON request up to 256 KB")
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict) or "prompt" not in body:
                raise ValueError("Missing prompt")
            stream = body.pop("stream", False)
            if type(stream) is not bool:
                raise ValueError("stream must be boolean")
            body.pop("model", None)
            job = self.server.worker.submit(Request(**body))
        except (TypeError, ValueError) as e:
            self.reply(400, {"error": str(e)})
            return
        meta = dict(
            id="cmpl-" + uuid4().hex,
            model=self.server.worker.engine.model.c["model_type"],
            object="text_completion",
            created=int(time.time()),
        )

        def response(p):
            return {
                **meta,
                "choices": [
                    {"index": 0, "text": p["text"], "finish_reason": p["finish_reason"]}
                ],
            }

        try:
            if stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                for part in events(job):
                    self.wfile.write(
                        (
                            "data: "
                            + json.dumps(response(part), ensure_ascii=False)
                            + "\n\n"
                        ).encode()
                    )
                    self.wfile.flush()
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
                            "total_tokens": result["prompt_tokens"]
                            + result["completion_tokens"],
                        },
                    },
                )
        except (BrokenPipeError, ConnectionResetError):
            job.cancelled = True


def create_server(model, port, batch_size):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.worker = Worker(model, batch_size)
    return server


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model", default=MINI)
    p.add_argument("--port", type=int, default=8031)
    p.add_argument("--batch", type=int, default=8)
    args = p.parse_args()
    server = create_server(Model(args.model), args.port, args.batch)
    print(f"http://127.0.0.1:{server.server_port}/v1/completions", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.worker.close()
        server.server_close()
