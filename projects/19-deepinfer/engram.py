"""Look up normalized token n-grams in the checkpoint's memory tables."""

import math

import numpy as np
from tokenizers import Regex, normalizers


def _moduli(start):
    number = start
    while True:
        if number > 1 and all(number % div for div in range(2, math.isqrt(number) + 1)):
            yield number
        number += 1


def token_map(tokenizer):
    normalize = normalizers.Sequence(
        [
            normalizers.NFKC(),
            normalizers.NFD(),
            normalizers.StripAccents(),
            normalizers.Lowercase(),
            normalizers.Replace(Regex("[ \\t\\r\\n]+"), " "),
        ]
    )
    identifiers = {}
    values = []
    for i in range(tokenizer.get_vocab_size()):
        piece = tokenizer.decode([i], skip_special_tokens=False)
        if "\ufffd" in piece:
            piece = tokenizer.id_to_token(i)
        else:
            text = normalize.normalize_str(piece)
            piece = text.strip() or (" " if text == " " else piece)
        values.append(identifiers.setdefault(piece, len(identifiers)))
    return np.array(values, np.int64), len(identifiers)


class Memory:
    def __init__(self, c, tokenizer):
        self.mapping, n = token_map(tokenizer)
        if n != c.get("engram_compressed_vocab_size", n):
            raise ValueError("Engram tokenizer and checkpoint vocabulary disagree")
        self.depth = c["engram_max_ngram_size"]
        self.pad = self.mapping[c["engram_pad_token_id"]]
        self.tables = {}
        generator = _moduli(c["engram_vocab_size"])
        fans = c["engram_n_heads"]
        for li, layer in enumerate(c["engram_layer_ids"]):
            mult = (
                2
                * np.random.default_rng(10007 * layer).integers(
                    0, max(1, (2**63 - 1) // n // 2), size=self.depth, dtype=np.int64
                )
                + 1
            )
            lengths = np.array([next(generator) for _ in range((self.depth - 1) * fans)], np.int64)
            offsets = np.cumsum(lengths) - lengths
            if lengths.sum() > c["engram_num_embeddings"][li]:
                raise ValueError("Engram bucket layout exceeds table capacity")
            self.tables[layer] = (mult, lengths, offsets)

    def rows(self, layer, tokens, position):
        factors, lengths, offsets = self.tables[layer]
        current = np.full(self.depth, self.pad, dtype=np.int64)
        recent = min(position + 1, self.depth)
        # Never form a text n-gram across an image boundary.
        for n in range(recent):
            token = tokens[(position - n) % len(tokens)]
            if token < 0:
                break
            current[n] = self.mapping[token]
        groups = np.bitwise_xor.accumulate(current * factors)[1:]
        return offsets + np.repeat(groups, len(lengths) // len(groups)) % lengths
