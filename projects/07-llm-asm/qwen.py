"""Stream text from a local Qwen2 or Qwen3 GGUF using the local decoder."""
import argparse
import codecs
import json
import struct
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

from gguf import GGUF, Tokenizer


class Decoder:
    def __init__(self, model, context=512, threads=4, engine=None):
        self.model, self.context = model, context
        plan = model.plan(context)
        self.vocab = len(model.meta["tokenizer.ggml.tokens"])
        self.width = model.meta[f"{model.arch}.embedding_length"]
        self.cache = []
        binary = engine or Path(__file__).parent / "build" / "qengine"
        self.worker = subprocess.Popen([str(binary), model.path, str(threads)],
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.worker.stdin.write(plan)

    def close(self):
        self.worker.stdin.close()
        self.worker.stdout.close()
        if self.worker.wait():
            raise RuntimeError("推理进程未正常退出")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def logits(self, tokens, embedding=False):
        if not tokens or len(tokens) > self.context or min(tokens) < 0 or max(tokens) >= self.vocab:
            raise ValueError("输入为空、超过上下文或词号越界")
        matched = 0
        for known, new in zip(self.cache, tokens[:-1]):
            if known != new:
                break
            matched += 1
        extra = tokens[matched:]
        self.worker.stdin.write(struct.pack(f"<II{len(extra)}I", matched, len(extra) | (int(embedding) << 31), *extra))
        self.worker.stdin.flush()
        size = (self.width if embedding else self.vocab) * 4
        data = self.worker.stdout.read(size)
        if len(data) != size:
            raise RuntimeError("推理进程未返回完整分数")
        self.cache = list(tokens)
        return np.frombuffer(data, dtype="<f4")

    def generate(self, tokenizer, prompt, count, temperature=0, top_p=1, seed=None):
        if count < 1 or len(prompt) + count - 1 > self.context:
            raise ValueError("生成长度需大于零并且不能超过剩余上下文")
        if not np.isfinite(temperature) or temperature < 0 or not 0 < top_p <= 1:
            raise ValueError("temperature 应非负，top_p 应在 (0,1] 范围内")
        rng = np.random.default_rng(seed)
        tokens = list(prompt)
        for _ in range(count):
            scores = self.logits(tokens)
            if temperature == 0:
                chosen = int(scores.argmax())
            else:
                probs = np.exp((scores.astype("d") - scores.max()) / temperature)
                probs /= probs.sum()
                if top_p < 1:
                    order = np.argsort(-probs)
                    rejected = np.cumsum(probs[order]) - probs[order] >= top_p
                    probs[order[rejected]] = 0
                    probs /= probs.sum()
                chosen = int(rng.choice(len(probs), p=probs))
            if chosen in tokenizer.end:
                break
            tokens.append(chosen)
            yield chosen


def decode_pieces(tokenizer, token_ids):
    # Some Chinese code points span multiple byte-level tokens.
    stream = codecs.getincrementaldecoder("utf-8")(errors="replace")
    for token in token_ids:
        text = stream.decode(tokenizer.decode(token))
        if text:
            yield text
    remainder = stream.decode(b"", final=True)
    if remainder:
        yield remainder


def options(parser):
    parser.add_argument("model", type=Path, help="本地 GGUF 文件")
    parser.add_argument("--engine", type=Path, help="指定可执行推理引擎")
    parser.add_argument("--context", type=int, default=512)
    parser.add_argument("--threads", type=int, default=4)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    parser.add_argument("prompt")
    parser.add_argument("-n", type=int, default=32)
    parser.add_argument("--chat", action="store_true", help="添加单轮对话标记")
    parser.add_argument("--temperature", type=float, default=0)
    parser.add_argument("--top-p", type=float, default=1)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--json", action="store_true", help="附输入、输出词号和运行时间")
    args = parser.parse_args()
    try:
        meta = GGUF(args.model)
        tokenizer = Tokenizer(meta.meta)
        prompt = tokenizer.prompt(args.prompt, args.chat)
        with Decoder(meta, args.context, args.threads, args.engine) as decoder:
            start = time.perf_counter()
            stream = decoder.generate(tokenizer, prompt, args.n, args.temperature, args.top_p, args.seed)
            if args.json:
                ids = list(stream)
                print(json.dumps({"prompt": prompt, "tokens": ids, "seconds": time.perf_counter()-start,
                                  "text": "".join(decode_pieces(tokenizer, ids))}, ensure_ascii=False))
            else:
                for piece in decode_pieces(tokenizer, stream):
                    print(piece, end="", flush=True)
                print()
    except (OSError, KeyError, ValueError, RuntimeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
