"""Bounded prompt caching and confidence-gated speculative decoding."""

from collections import Counter, OrderedDict, defaultdict
from dataclasses import asdict, dataclass


@dataclass
class Stats:
    calls: int = 0
    peak_batch: int = 0
    cached_tokens: int = 0
    prompt_tokens: int = 0
    draft_tokens: int = 0
    verified_tokens: int = 0
    rollbacks: int = 0
    skipped_layer_tokens: int = 0

    def report(self):
        return asdict(self)


class Prefixes:
    """Store prompt state excluding one token, never generated private output."""

    def __init__(self, budget):
        self.budget = budget
        self.data = OrderedDict()
        self.used = 0

    def load(self, seq):
        if not self.budget:
            return 0
        key = max(
            (k for k in self.data if len(k) < seq.prompt_length and seq.ids[: len(k)] == k),
            key=len,
            default=None,
        )
        if key is None:
            return 0
        seq.cache.restore(self.data[key])
        self.data.move_to_end(key)
        for _ in key:
            seq.todo.popleft()
        return len(key)

    def put(self, seq):
        if not self.budget or seq.prompt_length < 2:
            return
        key = seq.ids[:-1]
        if key in self.data:
            self.data.move_to_end(key)
            return
        size = seq.cache.bytes_per_token * len(key)
        if size > self.budget:
            return
        state = seq.cache.snapshot(len(key))
        size = state.nbytes
        if size > self.budget:
            return
        while self.used + size > self.budget:
            _, old = self.data.popitem(last=False)
            self.used -= old.nbytes
        self.data[key] = state
        self.used += state.nbytes


class NGramDraft:
    """Suggest likely continuations from supplied examples. No generated text is learned."""

    def __init__(self, tokenizer, corpus, depth=4):
        self.depth = depth
        self.table = defaultdict(Counter)
        for line in corpus:
            ids = tokenizer.encode(line, add_special_tokens=False).ids
            for j, t in enumerate(ids):
                for k in range(1, min(j, depth) + 1):
                    self.table[tuple(ids[j - k : j])][t] += 1

    def propose(self, seq, limit):
        history = list(seq.ids[-self.depth :]) + seq.generated[-self.depth :]
        draft = []
        confidence = 1.0
        for _ in range(limit):
            for k in range(min(self.depth, len(history)), 0, -1):
                counts = self.table.get(tuple(history[-k:]))
                if counts:
                    break
            if not counts:
                break
            token, n = counts.most_common(1)[0]
            confidence *= n / sum(counts.values())
            if confidence < 0.48:
                break
            history.append(token)
            draft.append(token)
        return draft
