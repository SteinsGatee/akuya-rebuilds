"""Token-level constrained sampling. The matcher is private to one generation."""

import json
from functools import lru_cache

import llguidance as ll
import numpy as np


class CharacterPieces:
    """The bundled WordLevel tokenizer joins one character at a time."""

    def __init__(self, tokenizer, bos, eos):
        self.tokens = [tokenizer.id_to_token(i).encode() for i in range(tokenizer.get_vocab_size())]
        # Character vocabularies alone cannot tokenize an incomplete UTF-8
        # prefix shared by multiple alternatives. Byte pieces serve the parser
        # only. The allowed mask is sliced to the model vocabulary below.
        self.ids = {token: i for i, token in enumerate(self.tokens)}
        self.longest = max(map(len, self.tokens))
        for byte in range(256):
            unit = bytes([byte])
            if unit not in self.ids:
                self.ids[unit] = len(self.tokens)
                self.tokens.append(unit)
        self.eos_token_id = eos
        self.bos_token_id = bos
        self.special_token_ids = list(tokenizer.get_added_tokens_decoder())

    def __call__(self, data):
        if isinstance(data, str):
            data = data.encode()
        i = 0
        ids = []
        while i < len(data):
            for n in range(min(self.longest, len(data) - i), 0, -1):
                token = self.ids.get(data[i : i + n])
                if token is not None:
                    ids.append(token)
                    i += n
                    break
        return ids


@lru_cache(4)
def vocabulary(model):
    data = model.tokenizer.to_str()
    stop = min(model.eos)
    if json.loads(data)["model"]["type"] == "WordLevel":
        return ll.LLTokenizer(
            ll.TokenizerWrapper(CharacterPieces(model.tokenizer, model.bos, stop))
        )
    return ll.LLTokenizer(data, eos_token=stop)


class Constraint:
    def __init__(self, model, spec):
        if not isinstance(spec, dict) or spec.get("schema_type") not in (
            "regex",
            "json_schema",
            "ebnf",
        ):
            raise ValueError("so_args needs schema_type regex, json_schema or ebnf")
        code = spec.get("schema")
        if isinstance(code, dict) and spec["schema_type"] == "json_schema":
            code = json.dumps(code, ensure_ascii=False)
        if not isinstance(code, str) or not code.strip():
            raise ValueError("Missing grammar or schema")
        try:
            if spec["schema_type"] == "json_schema":
                grammar = ll.JsonCompiler(separators=(",", ":")).compile(code)
            else:
                grammar = ll.grammar_from(spec["schema_type"], code)
            self.matcher = ll.LLMatcher(vocabulary(model), grammar)
        except Exception as exc:
            raise ValueError(f"Invalid grammar: {exc}") from exc
        if self.matcher.is_error():
            raise ValueError(self.matcher.get_error())
        self.eos = min(model.eos)

    def allowed(self, n_vocab):
        if self.matcher.is_stopped():
            if self.matcher.is_accepting():
                return np.array([self.eos])
            raise ValueError("Grammar has no continuation with this vocabulary")
        mask = np.unpackbits(
            np.frombuffer(self.matcher.compute_bitmask(), dtype=np.uint8), bitorder="little"
        )
        candidates = np.flatnonzero(mask[:n_vocab])
        if not len(candidates) or self.matcher.is_error():
            raise ValueError("No valid continuation for the model vocabulary")
        return candidates

    def consume(self, token):
        if token == self.eos and self.matcher.is_accepting():
            return True
        if not self.matcher.consume_token(token):
            raise ValueError(self.matcher.get_error() or "Token not accepted by grammar")
        return self.matcher.is_stopped() and self.matcher.is_accepting()
