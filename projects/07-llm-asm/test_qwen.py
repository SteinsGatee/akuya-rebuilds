"""Real GGUF container fixtures and an independent full-sequence NumPy decoder."""
from http.server import HTTPServer
import json
from pathlib import Path
import platform
import struct
import subprocess
import tempfile
import threading
import unittest
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import numpy as np

from classify import train
from gguf import BYTE, GGUF, Tokenizer
from qwen import Decoder, decode_pieces
from serve import handlers


def string(value):
    data = value.encode("utf-8")
    return struct.pack("<Q", len(data)) + data


def fixture(path, arch):
    """Generate short, dense weights with grouped attention and unequal Q width."""
    vocab = list(BYTE.values()) + ["<|im_start|>", "<|im_end|>", "ab"]
    info = {
        "general.architecture": arch, "general.name": "tiny",
        arch + ".embedding_length": 16, arch + ".feed_forward_length": 24,
        arch + ".block_count": 2, arch + ".attention.head_count": 4,
        arch + ".attention.head_count_kv": 2, arch + ".attention.key_length": 6,
        arch + ".attention.layer_norm_rms_epsilon": 1e-6, arch + ".rope.freq_base": 1e4,
        arch + ".context_length": 64, "tokenizer.ggml.model": "gpt2",
        "tokenizer.ggml.tokens": vocab, "tokenizer.ggml.merges": ["a b"],
        "tokenizer.ggml.eos_token_id": 257, "tokenizer.ggml.token_type": [1]*256 + [3, 3, 1],
    }
    rng = np.random.default_rng(42)
    weights = {}

    def add(name, *shape):
        weights[name] = rng.normal(1 if "norm" in name else 0, 0.11, shape).astype("<f4")

    add("token_embd.weight", len(vocab), 16)
    add("output_norm.weight", 16)
    if arch == "qwen2":
        add("output.weight", len(vocab), 16)
    for i in range(2):
        p = f"blk.{i}."
        add(p + "attn_norm.weight", 16)
        for k, rows in (("q", 24), ("k", 12), ("v", 12)):
            add(p + f"attn_{k}.weight", rows, 16)
            if arch == "qwen2":
                add(p + f"attn_{k}.bias", rows)
            elif k != "v":
                add(p + f"attn_{k}_norm.weight", 6)
        add(p + "attn_output.weight", 16, 24)
        add(p + "ffn_norm.weight", 16)
        add(p + "ffn_gate.weight", 24, 16)
        add(p + "ffn_up.weight", 24, 16)
        add(p + "ffn_down.weight", 16, 24)
    data = bytearray(struct.pack("<4sIQQ", b"GGUF", 3, len(weights), len(info)))
    for name, item in info.items():
        data.extend(string(name))
        if isinstance(item, str):
            data.extend(struct.pack("<I", 8) + string(item))
        elif isinstance(item, list):
            kind = 8 if isinstance(item[0], str) else 5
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
        data.extend(struct.pack(f"<I{matrix.ndim}QIQ", matrix.ndim, *matrix.shape[::-1], 0, len(payload)))
        payload.extend(matrix.tobytes())
    path.write_bytes(data + bytes(-len(data) % 32) + payload)
    return weights


def reference(w, ids):
    def rms(x, scale):
        return x * scale / np.sqrt(1e-6 + np.square(x).mean(axis=-1, keepdims=True))

    def rotate(x):
        a, b = np.split(x, 2, axis=-1)
        phase = np.arange(len(ids))[:, None, None] / np.power(10000, np.arange(3)/3)
        return np.concatenate([a*np.cos(phase)-b*np.sin(phase), b*np.cos(phase)+a*np.sin(phase)], axis=-1)

    x = w["token_embd.weight"][ids].astype("d")
    for layer in range(2):
        p = f"blk.{layer}."
        y = rms(x, w[p + "attn_norm.weight"])

        def project(role):
            name = p + "attn_" + role
            tensor = y @ w[name+".weight"].T + w.get(name+".bias", 0)
            tensor = tensor.reshape(len(ids), -1, 6)
            if name + "_norm.weight" in w:
                tensor = rms(tensor, w[name + "_norm.weight"])
            if role != "v":
                tensor = rotate(tensor)
            return np.repeat(tensor, 2 if role != "q" else 1, axis=1)

        q, k, v = map(project, "qkv")
        scores = np.einsum("thd,shd->hts", q, k) / np.sqrt(6)
        scores[:, np.triu(np.ones((len(ids), len(ids)), dtype=bool), 1)] = -np.inf
        a = np.exp(scores - scores.max(-1, keepdims=True))
        a /= a.sum(-1, keepdims=True)
        context = np.einsum("hts,shd->thd", a, v).reshape(len(ids), 24)
        x += context @ w[p+"attn_output.weight"].T
        y = rms(x, w[p+"ffn_norm.weight"])
        gate = y @ w[p+"ffn_gate.weight"].T
        activation = (y @ w[p+"ffn_up.weight"].T) * gate / (1 + np.exp(-gate))
        x += activation @ w[p+"ffn_down.weight"].T
    vec = rms(x[-1], w["output_norm.weight"])
    return w.get("output.weight", w["token_embd.weight"]) @ vec, vec


class Qwen(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engines = [Path("build/qengine")]
        if platform.system() == "Linux" and platform.machine() == "x86_64":
            cls.engines.append(Path("build/qengine-c"))

    def test_qwen2_and_qwen3_logits(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "example.gguf"
            for arch in ("qwen2", "qwen3"):
                weights = fixture(path, arch)
                model = GGUF(path)
                tokenizer = Tokenizer(model.meta)
                text = "abc，花🌿 123"
                ids = tokenizer.prompt(text, False)
                self.assertEqual(ids[0], 258)
                self.assertEqual("".join(decode_pieces(tokenizer, ids)), text)
                for binary in self.engines:
                    with Decoder(model, 64, 3, binary) as worker:
                        for seq in (ids, ids + [4], ids[:-2] + [65, 66], [8], ids):
                            logits, hidden = reference(weights, seq)
                            np.testing.assert_allclose(worker.logits(seq), logits, atol=2e-5)
                            np.testing.assert_allclose(worker.logits(seq, embedding=True), hidden, atol=2e-5)
                        with self.assertRaises(ValueError):
                            worker.logits([1] * 65)
            path.write_bytes(path.read_bytes()[:-100])
            with self.assertRaises(ValueError):
                GGUF(path)

    def test_simd_training(self):
        for engine in self.engines:
            features = np.eye(7, dtype="f")
            labels = [0, 1, 2, 2, 1, 0, 1]
            weights = train(features, labels, 3, engine, 25)
            np.testing.assert_array_equal((features @ weights.T).argmax(1), labels)

    def test_local_api(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "tiny.gguf"
            fixture(path, "qwen3")
            model = GGUF(path)
            with Decoder(model, 64, 1) as worker:
                with HTTPServer(("127.0.0.1", 0), handlers(worker, Tokenizer(model.meta), "tiny")) as api:
                    thread = threading.Thread(target=api.serve_forever, daemon=True)
                    thread.start()

                    def request(endpoint, obj=None):
                        data = json.dumps(obj).encode() if obj is not None else None
                        url = f"http://127.0.0.1:{api.server_port}/v1/{endpoint}"
                        with urlopen(Request(url, data, headers={"Content-Type": "application/json"}), timeout=5) as r:
                            return r.read()

                    try:
                        self.assertEqual(json.loads(request("models"))["data"][0]["id"], "tiny")
                        req = {"messages": [{"role": "user", "content": "abc"}], "max_tokens": 3}
                        result = json.loads(request("chat/completions", req))
                        stream = request("chat/completions", dict(req, stream=True))
                        parts = [json.loads(line[6:]) for line in stream.splitlines() if line.startswith(b"data: {")]
                        text = "".join(item["choices"][0]["delta"].get("content", "") for item in parts)
                        self.assertEqual(text, result["choices"][0]["message"]["content"])
                        self.assertTrue(stream.endswith(b"[DONE]\n\n"))
                        with self.assertRaises(HTTPError) as failed:
                            request("completions", {"prompt": "a", "max_tokens": 100})
                        self.assertEqual(failed.exception.code, 400)
                    finally:
                        api.shutdown()
                        thread.join()


if __name__ == "__main__":
    unittest.main()
