"""Read V4.1 text tensors one shard at a time. No checkpoint Python runs."""

import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from safetensors import safe_open


def normalized(key):
    parts = key.removeprefix("model.").split(".")
    if parts[0] == "vision":
        return ".".join(parts)
    aliases = {
        "self_attn": "attn",
        "mlp": "ffn",
        "weight_scale_inv": "scale",
        "e_score_correction_bias": "bias",
    }
    return ".".join(aliases.get(word, word) for word in parts)


class Shards:
    def __init__(self, root, *, required=None):
        self.root = Path(root).resolve()
        index = self.root / "model.safetensors.index.json"
        if index.is_file():
            names = json.loads(index.read_text())["weight_map"]
        else:
            with safe_open(self.root / "model.safetensors", framework="np") as s:
                names = {k: "model.safetensors" for k in s.keys()}
        self.index = {normalized(k): (v, k) for k, v in names.items()}
        if required is not None:
            missing = set(required) - self.index.keys()
            if missing:
                raise ValueError("Missing required tensor: " + min(missing))
            self.index = {name: self.index[name] for name in required}
        for name in {filename for filename, _ in self.index.values()}:
            path = (self.root / name).resolve()
            if (
                not path.is_relative_to(self.root)
                or path.suffix != ".safetensors"
                or not path.is_file()
            ):
                raise ValueError("Missing or external checkpoint shard " + name)

    def __contains__(self, k):
        return k in self.index

    @lru_cache(8)
    def _file(self, filename, framework):
        # Keep a small set of read-only maps so each projection does not have to
        # parse the same large shard header. No dense tensor is materialized here.
        return safe_open(self.root / filename, framework=framework, device="cpu")

    def _get(self, k, rows=None):
        file, entry = self.index[k]
        src = self._file(file, "np")
        dtype = src.get_slice(entry).get_dtype()
        if dtype in {"F32", "F16", "I8", "U8"}:
            data = src.get_tensor(entry) if rows is None else src.get_slice(entry)[rows]
            return np.asarray(data)
        # Torch provides BF16, FP8 and E8M0. Slice before converting, especially
        # for the per-row memory tables, which can contain hundreds of GB.
        x = self._file(file, "pt").get_tensor(entry)
        if rows is not None:
            x = x[rows]
        return x.float().numpy()

    def __getitem__(self, k):
        return self.tensor(k)

    def rows(self, k, ids):
        if k.rsplit(".", 1)[0] + ".scale" in self:
            return np.stack([self.tensor(k, int(i)) for i in ids])
        return np.stack([self._get(k, slice(int(i), int(i) + 1))[0] for i in ids]).astype(
            np.float32
        )

    @lru_cache(12)
    def tensor(self, k, row=None):
        selection = None if row is None else slice(row, row + 1)
        raw = self._get(k, selection)
        scale_name = k.rsplit(".", 1)[0] + ".scale"
        if k.endswith(".weight") and scale_name in self.index:
            if raw.dtype in (np.int8, np.uint8):
                scale = self._get(scale_name, selection)
                out = dequant4(raw, scale)
            else:
                per_row = ".engram.embed." in k
                if row is not None and not per_row:
                    selection = slice(row // 32, row // 32 + 1)
                scale = self._get(scale_name, selection)
                out = dequant8(raw, scale, row_block=1 if per_row else 32)
        else:
            out = raw.astype(np.float32, copy=False)
        return out if row is None else out[0]


def dequant4(packed, scale):
    """E2M1, low nibble first. One block scale per row and 32 inputs."""
    octets = packed.view(np.uint8)
    table = np.array([0, 0.5, 1, 1.5, 2, 3, 4, 6], np.float32)
    values = np.empty((packed.shape[0], packed.shape[1] * 2), np.float32)
    for code, out in ((octets & 15, values[:, ::2]), (octets >> 4, values[:, 1::2])):
        out[:] = np.where(code & 8, -table[code & 7], table[code & 7])
    if scale.shape != (len(values), (values.shape[1] + 31) // 32):
        raise ValueError("Invalid FP4 scale table")
    return values * scale.repeat(32, axis=1)[:, : values.shape[1]]


def dequant8(values, scale, *, row_block=32):
    """E4M3 values already converted by the reader. Dense blocks are 32 × 32, Engram blocks are 1 × 32."""
    h, w = values.shape
    if scale.shape != ((h + row_block - 1) // row_block, (w + 31) // 32):
        raise ValueError("Invalid FP8 scale table")
    return values.astype(np.float32) * scale.repeat(row_block, axis=0).repeat(32, axis=1)[:h, :w]
