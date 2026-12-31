"""Single-session, loopback-only text and chat completion service."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import time
import uuid

from qwen import Decoder, GGUF, Tokenizer, decode_pieces, options


def handlers(decoder, tokenizer, model_name):
    class Handler(BaseHTTPRequestHandler):
        def reply(self, body, status=200):
            encoded = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):
            if self.path == "/v1/models":
                self.reply({"object": "list", "data": [{"id": model_name, "object": "model"}]})
            else:
                self.send_error(404)

        def do_POST(self):
            if self.path not in ("/v1/chat/completions", "/v1/completions"):
                self.send_error(404)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1024 * 1024:
                    raise ValueError("请求正文应为 1 B 到 1 MiB")
                request = json.loads(self.rfile.read(length))
                if not isinstance(request, dict):
                    raise ValueError("需要 JSON 对象")
                if request.get("model", model_name) != model_name:
                    raise ValueError("模型名不匹配，可查询 /v1/models")
                chat = self.path == "/v1/chat/completions"
                if chat:
                    ids = tokenizer.messages(request["messages"])
                elif isinstance(request.get("prompt"), str):
                    ids = tokenizer.prompt(request["prompt"], False)
                else:
                    raise ValueError("prompt 必须是字符串")
                count = int(request.get("max_tokens", 32))
                temperature = float(request.get("temperature", 0))
                top_p = float(request.get("top_p", 1))
                stream = decoder.generate(tokenizer, ids, count, temperature, top_p, request.get("seed"))
                # Compute the first token before committing response headers so bad
                # shapes or generation settings still produce a regular HTTP 400.
                first = next(stream, None)
            except (TypeError, KeyError, ValueError, OverflowError) as exc:
                self.reply({"error": {"type": "invalid_request_error", "message": str(exc)}}, 400)
                return
            total = 0

            def generated():
                nonlocal total
                if first is not None:
                    total += 1
                    yield first
                for token in stream:
                    total += 1
                    yield token

            output = decode_pieces(tokenizer, generated())
            meta = dict(id="req-" + uuid.uuid4().hex, created=int(time.time()), model=model_name)
            kind = "chat.completion" if chat else "text_completion"

            def finish():
                return "length" if total == count else "stop"

            try:
                if not request.get("stream"):
                    body = "".join(output)
                    choice = dict(index=0, finish_reason=finish())
                    if chat:
                        choice["message"] = {"role": "assistant", "content": body}
                    else:
                        choice["text"] = body
                    usage = dict(prompt_tokens=len(ids), completion_tokens=total, total_tokens=len(ids)+total)
                    self.reply(dict(meta, object=kind, choices=[choice], usage=usage))
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()

                def emit(piece, reason=None):
                    choice = dict(index=0, finish_reason=reason)
                    if chat:
                        choice["delta"] = {"content": piece} if piece else {}
                    else:
                        choice["text"] = piece
                    packet = dict(meta, object=kind + ".chunk" if chat else kind, choices=[choice])
                    self.wfile.write(b"data: " + json.dumps(packet, ensure_ascii=False).encode() + b"\n\n")
                    self.wfile.flush()

                for chunk in output:
                    emit(chunk)
                emit("", finish())
                self.wfile.write(b"data: [DONE]\n\n")
            except (BrokenPipeError, ConnectionResetError):
                return

    return Handler


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    model = GGUF(args.model)
    with Decoder(model, args.context, args.threads, args.engine) as decoder:
        factory = handlers(decoder, Tokenizer(model.meta), model.meta["general.name"])
        with HTTPServer(("127.0.0.1", args.port), factory) as server:
            print(f"http://127.0.0.1:{server.server_port}/v1/models", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
