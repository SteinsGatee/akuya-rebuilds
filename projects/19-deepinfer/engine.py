"""A small continuous batcher shared by the CLI and HTTP server."""

import argparse
import json
import time
from collections import deque
from dataclasses import dataclass, field
from queue import Queue

import numpy as np
from tokenizers.decoders import DecodeStream

from constraints import Constraint
from model import MINI, load_model
from schedule import NGramDraft, Prefixes, Stats


@dataclass
class Request:
    prompt: str
    max_tokens: int = 32
    temperature: float = 0
    seed: int = 0
    options: list[str] | None = None
    so_args: dict | None = None
    top_k: int = 0
    top_p: float = 1.0
    images: list | None = None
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
        if (
            type(r.top_k) is not int
            or r.top_k < 0
            or not isinstance(r.top_p, (float, int))
            or not 0 < r.top_p <= 1
        ):
            raise ValueError("top_k must be nonnegative and top_p must be in (0,1]")
        if r.options is not None and r.so_args is not None:
            raise ValueError("Use one output constraint")
        self.grammar = Constraint(model, r.so_args) if r.so_args is not None else None
        self.rng = np.random.default_rng(r.seed)
        self.decoder = DecodeStream(skip_special_tokens=True)
        self.images = {}
        if r.images:
            if not hasattr(model, "expand_images"):
                raise ValueError("This model does not accept images")
            words = r.prompt.split("<image>")
            if len(words) != len(r.images) + 1:
                raise ValueError("Expected one <image> per file")
            ids = []
            for n, part in enumerate(words):
                if n:
                    ids.append(model.config["image_token_id"])
                ids.extend(model.tokenizer.encode(part, add_special_tokens=False).ids)
        else:
            ids = model.tokenizer.encode(r.prompt).ids
        if model.bos is not None and (not ids or ids[0] != model.bos):
            ids.insert(0, model.bos)
        if r.images:
            ids, self.images = model.expand_images(ids, r.images)
        self.prompt_length = len(ids)
        if not ids or len(ids) + r.max_tokens > model.context:
            raise ValueError(f"prompt + max_tokens must fit {model.context} tokens")
        self.ids = tuple(ids)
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
                    raise ValueError("an option is not representable within the token budget")
                self.choices.append(tokens)
        self.cache = None  # Allocate on admission, never for queued requests.
        self.skip = 0
        self.cacheable = not self.images

    def sample(self, model, logits):
        if self.choices is not None:
            # Restrict the next token to continuations of at least one choice.
            allowed = sorted({s[0] if s else min(model.eos) for s in self.choices})
            values = logits[allowed]
        elif self.grammar:
            allowed = self.grammar.allowed(len(logits))
            values = logits[allowed]
        else:
            allowed = None
            values = logits
        if self.request.temperature:
            p = (values.astype(np.float64) - values.max()) / self.request.temperature
            keep = len(p) if not self.request.top_k else min(self.request.top_k, len(p))
            order = np.argsort(-p, kind="stable")[:keep]
            weights = np.exp(p[order])
            if self.request.top_p < 1:
                keep = (
                    int(np.searchsorted(np.cumsum(weights), self.request.top_p * weights.sum())) + 1
                )
                order, weights = order[:keep], weights[:keep]
            k = int(self.rng.choice(order, p=weights / weights.sum()))
        else:
            k = int(np.argmax(values))
        token = k if allowed is None else allowed[k]
        if self.choices is not None:
            self.choices = [s[1:] for s in self.choices if s and s[0] == token]
        return token

    def accept(self, model, logits):
        if self.todo:
            return False
        self.last_scores = logits.copy()
        token = self.sample(model, logits)
        reason, delta = None, ""
        self.generated.append(token)
        accepted = self.grammar.consume(token) if self.grammar else False
        if token in model.eos:
            reason = "stop"
        else:
            delta = self.decoder.step(model.tokenizer, token) or ""
            if accepted:
                reason = "stop"
            elif len(self.generated) >= self.request.max_tokens:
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
    def __init__(self, model, batch_size=8, *, chunk=64, cache_mb=32, draft=None, draft_length=5):
        if batch_size < 1 or chunk < 1 or cache_mb < 0 or not 1 <= draft_length <= 16:
            raise ValueError("Invalid scheduler settings")
        self.model = model
        self.batch_size = batch_size
        self.chunk = chunk
        self.prefixes = Prefixes(int(cache_mb * 1024**2))
        self.draft = draft
        self.draft_length = draft_length
        self.incoming = Queue()
        self.active = []
        self.stats = Stats()

    @property
    def calls(self):
        return self.stats.calls

    @property
    def max_active(self):
        return self.stats.peak_batch

    def submit(self, request):
        self.incoming.put(Sequence(self.model, request))
        return request

    def _admit(self):
        self.active = [s for s in self.active if not s.request.cancelled]
        while len(self.active) < self.batch_size and not self.incoming.empty():
            seq = self.incoming.get_nowait()
            if seq.request.cancelled:
                continue
            seq.cache = self.model.state(seq.prompt_length + seq.request.max_tokens)
            if seq.images:
                seq.cache.image_positions = seq.images
            if getattr(self.model, "compact", False):
                seq.skip = self.model.prepare_prompt(seq.cache, seq.prompt_length)
                # A truncated suffix depends on the end of the prompt as well
                # as its prefix. Never share it with different pivot positions.
                seq.cacheable = seq.cacheable and not seq.skip
            if seq.cacheable:
                self.stats.cached_tokens += self.prefixes.load(seq)
            self.stats.prompt_tokens += seq.prompt_length
            self.active.append(seq)
        self.stats.peak_batch = max(self.stats.peak_batch, len(self.active))

    def _finish(self, seq, row):
        try:
            return seq.accept(self.model, row)
        except ValueError as exc:
            seq.request.output.put(exc)
            return True

    def _verify(self, seq, candidates, base, scores):
        # Stop consuming target samples on the first disagreement. The suffix
        # remains uncommitted and is overwritten at the next cache position.
        for i, row in enumerate(scores):
            if i:
                seq.todo.popleft()
            done = self._finish(seq, row)
            if i < len(candidates):
                if seq.generated and seq.generated[-1] == candidates[i]:
                    self.stats.verified_tokens += 1
                else:
                    seq.cache.position = base + i + 1
                    self.stats.rollbacks += 1
                    return done
            if done:
                return True
        return False

    def tick(self):
        self._admit()
        if not self.active:
            return False
        groups = {}
        proposals = {}
        finished = set()
        for seq in self.active:
            if seq.skip:
                n = min(seq.skip, self.chunk)
                batch = [seq.todo.popleft() for _ in range(n)]
                self.stats.skipped_layer_tokens += self.model.prime_sources(batch, seq.cache)
                self.stats.calls += 1
                seq.skip -= n
                continue
            if self.draft and seq.generated:
                left = seq.request.max_tokens - len(seq.generated)
                candidates = self.draft.propose(seq, min(left - 1, self.draft_length))
                proposals.setdefault(seq.cache.position, []).append((seq, candidates))
                continue
            length = min(len(seq.todo), self.chunk)
            # One-token decoding supports ragged lengths. Longer chunks are
            # grouped by the start position to avoid padding prompt keys.
            key = (length, seq.cache.position if length > 1 else -1)
            groups.setdefault(key, []).append(seq)
        for base, jobs in proposals.items():
            # Keep the cohort aligned instead of launching many tiny kernels.
            n = min(len(draft) for _, draft in jobs)
            if not n:
                groups.setdefault((1, -1), []).extend(seq for seq, _ in jobs)
                continue
            jobs = [(seq, draft[:n]) for seq, draft in jobs]
            self.stats.draft_tokens += n * len(jobs)
            self.stats.calls += 1
            inputs = [[s.todo.popleft(), *d] for s, d in jobs]
            scores = self.model.block(inputs, [s.cache for s, _ in jobs], all_logits=True)
            for (seq, guesses), rows in zip(jobs, scores):
                if self._verify(seq, guesses, base, rows):
                    finished.add(seq)
        for (length, _), group in groups.items():
            self.stats.calls += 1
            states = [s.cache for s in group]
            if length == 1:
                logits = self.model.advance([s.todo.popleft() for s in group], states)
            else:
                tokens = [[s.todo.popleft() for _ in range(length)] for s in group]
                logits = self.model.block(tokens, states)
            for seq, row in zip(group, logits):
                if not seq.todo and not seq.generated and seq.cacheable:
                    self.prefixes.put(seq)
                if self._finish(seq, row):
                    finished.add(seq)
        self.active = [s for s in self.active if s not in finished]
        return True

    def run(self, requests):
        requests = list(requests)
        for r in requests:
            if r.cancelled:
                raise ValueError("Cannot run a cancelled request")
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


def configure_model(args, model):
    import atexit

    if args.compact or args.context_workers or args.expert_workers:
        if not hasattr(model, "prime_sources"):
            raise ValueError(
                "Expert dispatch, context partitioning and compact prefill require V4.1"
            )
        from parallel import ContextShards, Experts

        model.compact = args.compact
        if args.context_workers:
            model.context_shards = ContextShards(args.context_workers)
            atexit.register(model.context_shards.close)
        if args.expert_workers:
            model.parallel = Experts(args.model, args.expert_workers)
            atexit.register(model.parallel.close)


def flash_flags(parser):
    parser.add_argument("--expert-workers", type=int, default=0, help="V4.1 expert processes")
    parser.add_argument(
        "--context-workers", type=int, default=0, help="V4.1 CPU attention partitions"
    )
    parser.add_argument("--compact", action="store_true", help="V4.1 bounded consumer-layer replay")


def draft_from(args, model):
    if sum(bool(x) for x in [args.draft_weights, args.draft_corpus, args.dspark]) > 1:
        raise ValueError("Use only one draft source")
    if args.dspark:
        if not hasattr(model, "enable_dspark"):
            raise ValueError("--dspark requires a V4.1 checkpoint with mtp weights")
        return model.enable_dspark()
    if args.draft_weights:
        from predictor import BlockDraft

        return BlockDraft(args.draft_weights)
    if args.draft_corpus:
        return NGramDraft(model.tokenizer, args.draft_corpus.read().splitlines())
    return None


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("prompt", nargs="+")
    p.add_argument("--model", default=MINI)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--max-tokens", type=int, default=32)
    p.add_argument("--temperature", type=float, default=0)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--options", nargs="+")
    p.add_argument("--device", choices=["numpy", "cpu", "mps", "cuda"], default="numpy")
    p.add_argument("--so", type=json.loads, help="structured output spec as JSON")
    p.add_argument("--draft-corpus", type=argparse.FileType("r", encoding="utf-8"))
    p.add_argument("--chunk", type=int, default=64)
    p.add_argument("--top-k", type=int, default=0)
    p.add_argument("--top-p", type=float, default=1.0)
    flash_flags(p)
    p.add_argument("--draft-weights")
    p.add_argument("--dspark", action="store_true")
    p.add_argument("--image", action="append", help="local file for an <image> placeholder")
    args = p.parse_args()
    model = load_model(args.model, args.device)
    configure_model(args, model)
    draft = draft_from(args, model)
    engine = Engine(model, args.batch, chunk=args.chunk, draft=draft)
    start = time.perf_counter()
    results = engine.run(
        [
            Request(
                text,
                args.max_tokens,
                args.temperature,
                args.seed,
                args.options,
                args.so,
                args.top_k,
                args.top_p,
                images=args.image,
            )
            for text in args.prompt
        ]
    )
    elapsed = time.perf_counter() - start
    for prompt, result in zip(args.prompt, results):
        print(json.dumps({"prompt": prompt, **result}, ensure_ascii=False))
    print(
        json.dumps(
            dict(
                **engine.stats.report(),
                tokens_per_second=round(sum(r["completion_tokens"] for r in results) / elapsed, 1),
            )
        )
    )
