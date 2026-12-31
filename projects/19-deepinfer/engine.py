"""A small continuous batcher shared by the CLI and HTTP server."""

import argparse
import json
import time
from collections import deque
from dataclasses import dataclass, field
from queue import Queue

import numpy as np
from tokenizers.decoders import DecodeStream

from model import MINI, Model


@dataclass
class Request:
    prompt: str
    max_tokens: int = 32
    temperature: float = 0
    seed: int = 0
    options: list[str] | None = None
    output: Queue = field(default_factory=Queue, init=False)
    cancelled: bool = field(default=False, init=False)


class Sequence:
    def __init__(self, model, request):
        self.request = r = request
        if not isinstance(r.prompt, str) or not r.prompt:
            raise ValueError("prompt must be a nonempty string")
        if type(r.max_tokens) is not int or not 1 <= r.max_tokens <= model.context:
            raise ValueError("max_tokens must fit the model context")
        if type(r.temperature) not in (float, int) or not 0 <= r.temperature <= 5:
            raise ValueError("temperature must be in [0, 5]")
        if type(r.seed) is not int or r.seed < 0:
            raise ValueError("seed must be a nonnegative integer")
        self.rng = np.random.default_rng(r.seed)
        self.decoder = DecodeStream(skip_special_tokens=True)
        ids = model.tokenizer.encode(r.prompt).ids
        if model.bos is not None and (not ids or ids[0] != model.bos):
            ids.insert(0, model.bos)
        self.prompt_length = len(ids)
        if not ids or len(ids) + r.max_tokens > model.context:
            raise ValueError(f"prompt + max_tokens must fit {model.context} tokens")
        self.todo = deque(ids)
        self.generated = []
        self.choices = None
        if r.options is not None:
            if (
                not isinstance(r.options, list)
                or not r.options
                or not all(isinstance(s, str) and s for s in r.options)
            ):
                raise ValueError("options must contain nonempty strings")
            self.choices = []
            for text in r.options:
                tokens = model.tokenizer.encode(text, add_special_tokens=False).ids
                if model.tokenizer.decode(tokens) != text or len(tokens) > r.max_tokens:
                    raise ValueError(
                        "an option is not representable within the token budget"
                    )
                self.choices.append(tokens)
        self.cache = None  # Allocate on admission, never for queued requests.

    def sample(self, model, logits):
        if self.choices is not None:
            # Restrict the next token to continuations of at least one choice.
            allowed = sorted({s[0] if s else min(model.eos) for s in self.choices})
            values = logits[allowed]
        else:
            allowed = None
            values = logits
        if self.request.temperature:
            p = (values.astype(np.float64) - values.max()) / self.request.temperature
            p = np.exp(p)
            k = int(self.rng.choice(len(p), p=p / p.sum()))
        else:
            k = int(np.argmax(values))
        token = k if allowed is None else allowed[k]
        if self.choices is not None:
            self.choices = [s[1:] for s in self.choices if s and s[0] == token]
        return token

    def accept(self, model, logits):
        if self.todo:
            return False
        token = self.sample(model, logits)
        reason, delta = None, ""
        self.generated.append(token)
        if token in model.eos:
            reason = "stop"
        else:
            delta = self.decoder.step(model.tokenizer, token) or ""
            if len(self.generated) >= self.request.max_tokens:
                reason = "length"
            else:
                self.todo.append(token)
        self.request.output.put(
            dict(
                text=delta,
                finish_reason=reason,
                prompt_tokens=self.prompt_length,
                completion_tokens=len(self.generated),
            )
        )
        return reason is not None


class Engine:
    def __init__(self, model, batch_size=8):
        if batch_size < 1:
            raise ValueError("batch size must be positive")
        self.model = model
        self.batch_size = batch_size
        self.incoming = Queue()
        self.active = []
        self.calls = 0
        self.max_active = 0

    def submit(self, request):
        self.incoming.put(Sequence(self.model, request))
        return request

    def tick(self):
        self.active = [s for s in self.active if not s.request.cancelled]
        while len(self.active) < self.batch_size and not self.incoming.empty():
            seq = self.incoming.get_nowait()
            if seq.request.cancelled:
                continue
            seq.cache = self.model.state(seq.prompt_length + seq.request.max_tokens)
            self.active.append(seq)
        if not self.active:
            return False
        self.calls += 1
        self.max_active = max(self.max_active, len(self.active))
        logits = self.model.advance(
            [s.todo.popleft() for s in self.active], [s.cache for s in self.active]
        )
        self.active = [
            s for s, row in zip(self.active, logits) if not s.accept(self.model, row)
        ]
        return True

    def run(self, requests):
        for r in requests:
            self.submit(r)
        while self.tick():
            pass
        return [collect(r) for r in requests]


def events(request):
    while True:
        event = request.output.get()
        if isinstance(event, Exception):
            raise event
        yield event
        if event["finish_reason"]:
            return


def collect(request):
    parts = list(events(request))
    return {**parts[-1], "text": "".join(p["text"] for p in parts)}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("prompt", nargs="+")
    p.add_argument("--model", default=MINI)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--max-tokens", type=int, default=32)
    p.add_argument("--temperature", type=float, default=0)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--options", nargs="+")
    args = p.parse_args()
    model = Model(args.model)
    engine = Engine(model, args.batch)
    start = time.perf_counter()
    results = engine.run(
        [
            Request(text, args.max_tokens, args.temperature, args.seed, args.options)
            for text in args.prompt
        ]
    )
    elapsed = time.perf_counter() - start
    for prompt, result in zip(args.prompt, results):
        print(json.dumps({"prompt": prompt, **result}, ensure_ascii=False))
    print(
        json.dumps(
            dict(
                peak_batch=engine.max_active,
                forward_calls=engine.calls,
                tokens_per_second=round(
                    sum(r["completion_tokens"] for r in results) / elapsed, 1
                ),
            )
        )
    )
