"""GGUF v2/v3 metadata, tensor directory and Qwen's byte-level BPE."""
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import struct

import regex

# GGML scalar codes. Rows may mix encodings in one GGUF, e.g. Q4_K_M uses Q6_K.
BLOCKS = {0: (1, 4), 1: (1, 2), 2: (32, 18), 8: (32, 34),
          12: (256, 144), 13: (256, 176), 14: (256, 210), 30: (1, 2)}


@dataclass(frozen=True)
class Tensor:
    shape: tuple
    kind: int
    offset: int


def metadata(stream):
    def read(fmt):
        n = struct.calcsize("<" + fmt)
        raw = stream.read(n)
        if len(raw) != n:
            raise ValueError("GGUF 文件在元数据中间结束")
        return struct.unpack("<" + fmt, raw)

    def string():
        length, = read("Q")
        if length > 1 << 27:
            raise ValueError("GGUF 字符串过长")
        data = stream.read(length)
        if len(data) != length:
            raise ValueError("GGUF 字符串长度不符")
        return data.decode("utf-8")

    def value(kind):
        if kind == 8:
            return string()
        if kind == 9:
            item_type, n = read("IQ")
            if n > 1 << 24:
                raise ValueError("GGUF 数组过大")
            return [value(item_type) for _ in range(n)]
        fmt = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i",
               6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}.get(kind)
        if not fmt:
            raise ValueError(f"不支持 GGUF 元数据类型 {kind}")
        return read(fmt)[0]

    magic, version, count, pairs = read("4sIQQ")
    if magic != b"GGUF" or version not in (2, 3):
        raise ValueError("需要一个小端 GGUF v2/v3 模型")
    props = {}
    for _ in range(pairs):
        name = string()
        props[name] = value(read("I")[0])
    directory = {}
    for _ in range(count):
        name, rank = string(), read("I")[0]
        if rank not in (1, 2):
            raise ValueError(f"{name} 不是稠密向量或矩阵")
        shape = read("Q" * rank)
        kind, offset = read("IQ")
        directory[name] = Tensor(shape, kind, offset)
    alignment = props.get("general.alignment", 32)
    if alignment <= 0:
        raise ValueError("GGUF 对齐值无效")
    base = (stream.tell() + alignment - 1) // alignment * alignment
    return props, directory, base


class GGUF:
    def __init__(self, path):
        self.path = Path(path)
        with self.path.open("rb") as stream:
            self.meta, self.tensors, self.base = metadata(stream)
        self.arch = self.meta["general.architecture"]
        if self.arch not in ("qwen2", "qwen3"):
            raise ValueError(f"模型架构 {self.arch} 需要不同的推理内核")
        size = self.path.stat().st_size
        for key, t in self.tensors.items():
            if t.kind not in BLOCKS:
                raise ValueError(f"{key} 的 GGML 类型 {t.kind} 暂不支持")
            block, length = BLOCKS[t.kind]
            cols, rows = t.shape if len(t.shape) == 2 else (*t.shape, 1)
            if not cols or not rows or cols % block or self.base + t.offset + rows * (cols // block) * length > size:
                raise ValueError(f"GGUF 张量尺寸、偏移或文件长度错误：{key}")

    def plan(self, context):
        prefix = self.arch + "."
        m = {k[len(prefix):]: v for k, v in self.meta.items() if k.startswith(prefix)}
        width, hidden, depth = m["embedding_length"], m["feed_forward_length"], m["block_count"]
        heads, kv = m["attention.head_count"], m["attention.head_count_kv"]
        dim = m.get("attention.key_length", width // heads)
        vocab = len(self.meta["tokenizer.ggml.tokens"])
        if (heads % kv or dim % 2 or m.get("attention.value_length", dim) != dim or
                m.get("rope.dimension_count", dim) != dim or "rope.scaling.type" in m and
                m["rope.scaling.type"] not in ("none", "") or not 1 <= context <= m["context_length"]):
            raise ValueError("不支持该注意力头、RoPE 缩放方式或上下文长度")
        config = bytearray(struct.pack("<4s8Iff", b"AKQ1", width, hidden, depth, heads, kv, dim, context,
                                       vocab, m["attention.layer_norm_rms_epsilon"], m.get("rope.freq_base", 10000.0)))

        def add(name, shape, optional=False):
            t = self.tensors.get(name)
            if t is None and optional:
                config.extend(bytes(16))
            elif t is None or t.shape != shape:
                raise ValueError(f"缺少张量或形状错误：{name} 期望 {shape}")
            else:
                config.extend(struct.pack("<QII", self.base + t.offset, t.kind, 1))

        add("token_embd.weight", (width, vocab))
        add("output_norm.weight", (width,))
        add("output.weight" if "output.weight" in self.tensors else "token_embd.weight", (width, vocab))
        for i in range(depth):
            block = f"blk.{i}."
            add(block + "attn_norm.weight", (width,))
            for key, n in (("q", heads), ("k", kv), ("v", kv)):
                add(block + f"attn_{key}.weight", (width, dim * n))
                add(block + f"attn_{key}.bias", (dim * n,), optional=True)
            for key in ("q", "k"):
                add(block + f"attn_{key}_norm.weight", (dim,), optional=self.arch == "qwen2")
            add(block + "attn_output.weight", (dim * heads, width))
            add(block + "ffn_norm.weight", (width,))
            add(block + "ffn_gate.weight", (width, hidden))
            add(block + "ffn_up.weight", (width, hidden))
            add(block + "ffn_down.weight", (hidden, width))
        return bytes(config)


def byte_table():
    visible = {*range(33, 127), *range(161, 173), *range(174, 256)}
    next_hidden = iter(range(256, 512))
    return {i: chr(i if i in visible else next(next_hidden)) for i in range(256)}


BYTE = byte_table()
UNBYTE = {v: k for k, v in BYTE.items()}
SPLIT = regex.compile(r"(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+")


class Tokenizer:
    def __init__(self, props):
        data = {k[len("tokenizer.ggml."):]: v for k, v in props.items() if k.startswith("tokenizer.ggml.")}
        if data["model"] != "gpt2":
            raise ValueError("需要 GPT-2 字节级 BPE 词表")
        self.tokens = data["tokens"]
        self.ids = {token: i for i, token in enumerate(self.tokens)}
        self.merges = {tuple(pair.split(" ", 1)): rank for rank, pair in enumerate(data["merges"])}
        self.special = {i for i, code in enumerate(data.get("token_type", ())) if code in (3, 4)}
        self.initial = [data["bos_token_id"]] if data.get("add_bos_token") else []
        self.end = {data["eos_token_id"]}
        for key in ("<|im_end|>", "<|endoftext|>", "<｜end▁of▁sentence｜>"):
            if key in self.ids:
                self.end.add(self.ids[key])

    @lru_cache(maxsize=8192)
    def word(self, s):
        pieces = [BYTE[b] for b in s.encode("utf-8")]
        while len(pieces) > 1:
            pair = min(zip(pieces, pieces[1:]), key=lambda p: self.merges.get(p, float("inf")))
            if pair not in self.merges:
                break
            result = []
            i = 0
            while i < len(pieces):
                if i + 1 < len(pieces) and (pieces[i], pieces[i+1]) == pair:
                    result.append(pieces[i] + pieces[i+1])
                    i += 2
                else:
                    result.append(pieces[i])
                    i += 1
            pieces = result
        return tuple(self.ids[p] for p in pieces)

    def encode(self, text):
        return [i for span in SPLIT.findall(text) for i in self.word(span)]

    def decode(self, token):
        if token in self.special:
            return self.tokens[token].encode()
        return bytes(UNBYTE[c] for c in self.tokens[token])

    def prompt(self, text, chat):
        if not chat:
            return self.initial + self.encode(text)
        return self.messages([{"role": "user", "content": text}])

    def messages(self, messages):
        if not isinstance(messages, list) or not messages:
            raise ValueError("对话需要至少一条消息")
        deepseek = "<｜User｜>" in self.ids and "<｜Assistant｜>" in self.ids
        if not deepseek and not {"<|im_start|>", "<|im_end|>"} <= self.ids.keys():
            raise ValueError("词表缺少支持的聊天标记，请使用纯文本续写")
        result = list(self.initial)
        for message in messages:
            role, text = message["role"], message["content"]
            if role not in ("system", "user", "assistant") or not isinstance(text, str):
                raise ValueError("需要文本形式的 system、user 或 assistant 消息")
            if deepseek:
                if role != "system":
                    result.append(self.ids["<｜User｜>" if role == "user" else "<｜Assistant｜>"])
                result += self.encode(text)
                if role == "assistant":
                    result.append(self.ids["<｜end▁of▁sentence｜>"])
            else:
                result += [self.ids["<|im_start|>"]] + self.encode(role + "\n" + text)
                result += [self.ids["<|im_end|>"]] + self.encode("\n")
        if deepseek:
            result.append(self.ids["<｜Assistant｜>"])
        else:
            result += [self.ids["<|im_start|>"]] + self.encode("assistant\n")
        return result
