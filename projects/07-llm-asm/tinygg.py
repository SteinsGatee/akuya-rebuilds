"""Fit a small output layer over two randomly initialized quantized Qwen blocks."""
import argparse
from pathlib import Path
import struct
import tempfile

import numpy as np

from gguf import BYTE, GGUF
from qwen import Decoder


def string(value):
    data = value.encode("utf-8")
    return struct.pack("<Q", len(data)) + data


def write_gguf(path, info, weights, types):
    data = bytearray(struct.pack("<4sIQQ", b"GGUF", 3, len(weights), len(info)))
    for name, item in info.items():
        data.extend(string(name))
        if isinstance(item, str):
            data.extend(struct.pack("<I", 8) + string(item))
        elif isinstance(item, list):
            kind = 8 if not item or isinstance(item[0], str) else 5
            data.extend(struct.pack("<IIQ", 9, kind, len(item)))
            for v in item:
                data.extend(string(v) if kind == 8 else struct.pack("<i", v))
        elif isinstance(item, float):
            data.extend(struct.pack("<If", 6, item))
        else:
            data.extend(struct.pack("<II", 4, item))
    payload = bytearray()
    for name, matrix in weights.items():
        payload.extend(bytes(-len(payload) % 32))
        data.extend(string(name))
        kind = types.get(name, 0)
        data.extend(struct.pack(f"<I{matrix.ndim}QIQ", matrix.ndim, *matrix.shape[::-1], kind, len(payload)))
        payload.extend(pack(matrix, kind) if kind else matrix.astype("<f4").tobytes())
    path.write_bytes(data + bytes(-len(data) % 32) + payload)


def pack(matrix, kind):
    """Convert signed rows to Q8_0, or to K blocks with unit group multipliers."""
    block = 32 if kind == 8 else 256
    rows = matrix.reshape(-1, block)
    limit = {8: 127, 12: 7, 14: 31}[kind]
    scale = (np.abs(rows).max(axis=1, keepdims=True) / limit).astype("<f2")
    q = np.rint(rows / np.where(scale == 0, 1, scale)).clip(-limit, limit).astype(np.int16)
    if kind == 8:
        return np.hstack((scale.view("u1"), q.astype("i1").view("u1"))).tobytes()

    codes = (q + limit + 1).astype("u1").reshape(-1, 8, 32)
    low = codes & 15
    if kind == 12:
        pairs = low[:, ::2] | (low[:, 1::2] << 4)
        # In Q4_K, q=8 represents zero and each group uses the same scale.
        group = np.tile(np.array([1]*8 + [17]*4, "u1"), (len(rows), 1))
        return np.hstack((scale.view("u1"), (scale * 8).astype("<f2").view("u1"),
                          group, pairs.reshape(-1, 128))).tobytes()
    pairs = low[:, [0,1,4,5]] | (low[:, [2,3,6,7]] << 4)
    upper = codes >> 4
    high = upper[:, 0::4] | (upper[:, 1::4] << 2) | (upper[:, 2::4] << 4) | (upper[:, 3::4] << 6)
    group = np.ones((len(rows), 16), dtype="u1")
    return np.hstack((pairs.reshape(-1, 128), high.reshape(-1, 64), group, scale.view("u1"))).tobytes()


def train(path, arch, examples):
    """The model is an ordinary GGUF. Prompts and answers are not stored in it."""
    q3 = arch == "qwen3"
    h, hidden, d = (64, 128, 32) if q3 else (256, 512, 64)
    vocab = list(BYTE.values()) + ["<|endoftext|>"]
    info = {
        "general.architecture": arch, "general.name": f"Pocket {arch} · byte completion",
        "general.quantization_version": 2,
        arch+".embedding_length": h, arch+".feed_forward_length": hidden,
        arch+".attention.head_count": 4, arch+".attention.head_count_kv": 2,
        arch+".attention.key_length": d, arch+".attention.value_length": d,
        arch+".attention.layer_norm_rms_epsilon": 1e-6, arch+".rope.freq_base": 1e4,
        arch+".context_length": 128, arch+".block_count": 2,
        "tokenizer.ggml.model": "gpt2", "tokenizer.ggml.pre": "qwen2",
        "tokenizer.ggml.tokens": vocab, "tokenizer.ggml.merges": [],
        "tokenizer.ggml.eos_token_id": 256, "tokenizer.ggml.token_type": [1] * 256 + [3],
    }
    rng = np.random.default_rng(21)
    weights, types = {}, {}

    def add(name, *shape):
        if len(shape) == 1:
            values = rng.normal(1 if "norm" in name else 0, 0.04, shape)
        else:
            values = rng.normal(0, 0.65 / np.sqrt(shape[1]), shape)
            high = name == "output.weight" or name.endswith(("ffn_down.weight", "attn_v.weight"))
            types[name] = 8 if q3 else 14 if high else 12
        weights[name] = values.astype("<f4")

    add("token_embd.weight", len(vocab), h)
    add("output_norm.weight", h)
    add("output.weight", len(vocab), h)
    for layer in range(2):
        p = f"blk.{layer}."
        add(p + "attn_norm.weight", h)
        for role, heads in (("q", 4), ("k", 2), ("v", 2)):
            add(p + f"attn_{role}.weight", d*heads, h)
            if not q3:
                add(p + f"attn_{role}.bias", d*heads)
            elif role != "v":
                add(p + f"attn_{role}_norm.weight", d)
        add(p + "attn_output.weight", h, 4*d)
        add(p + "ffn_norm.weight", h)
        add(p + "ffn_gate.weight", hidden, h)
        add(p + "ffn_up.weight", hidden, h)
        add(p + "ffn_down.weight", h, hidden)

    states, labels = [], []
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)/"base.gguf"
        write_gguf(base, info, weights, types)
        with Decoder(GGUF(base), context=128, threads=1) as decoder:
            for prefix, suffix in examples:
                ids = list(prefix.encode())
                for target in [*suffix.encode(), 256]:
                    states.append(decoder.logits(ids, embedding=True))
                    labels.append(target)
                    ids.append(target)
    if not states:
        raise ValueError("需要至少一条训练样例")
    # Least-squares readout, then quantize the learned weights as well.
    x = np.asarray(states, dtype="d")
    y = np.eye(len(vocab))[labels] * 8
    weights["output.weight"] = np.linalg.lstsq(x, y, rcond=1e-5)[0].T.astype("f")
    write_gguf(path, info, weights, types)
    print(f"{arch}  {sum(a.size for a in weights.values()):,} parameters  {path.stat().st_size:,} bytes  {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pairs", type=Path, default=Path("examples/complete.tsv"))
    args = parser.parse_args()
    pairs = [line.split("\t", 1) for line in args.pairs.read_text(encoding="utf-8").splitlines() if line]
    for architecture in ("qwen2", "qwen3"):
        train(Path("build") / (architecture + ".gguf"), architecture, pairs)
