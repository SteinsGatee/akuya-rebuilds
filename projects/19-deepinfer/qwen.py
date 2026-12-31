"""Vectorized Qwen2/R1-Distill execution on PyTorch devices.

Uses raw checkpoint tensors, not the Transformers model class. GGUF is
dequantized in bounded row blocks on load; model execution stays on device.
"""

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
from safetensors import safe_open
from tokenizers import Tokenizer
from torch.nn import functional as F


@dataclass
class DeviceState:
    kv: torch.Tensor
    position: int = 0

    @property
    def bytes_per_token(self):
        return self.kv.nbytes // self.kv.shape[-2]

    def snapshot(self, length):
        return self.kv[..., :length, :].clone()

    def restore(self, saved):
        self.position = saved.shape[-2]
        self.kv[..., : self.position, :].copy_(saved)


def _gguf_tokenizer(fields):
    from tokenizers import Regex, decoders, models, normalizers, pre_tokenizers

    if fields["tokenizer.ggml.pre"].contents() != "qwen2":
        raise ValueError("Expected a Qwen2 byte-level tokenizer")
    pieces = fields["tokenizer.ggml.tokens"].contents()
    merges = [tuple(m.split(" ", 1)) for m in fields["tokenizer.ggml.merges"].contents()]
    types = fields["tokenizer.ggml.token_type"].contents()
    vocab = {piece: i for i, piece in enumerate(pieces)}
    t = Tokenizer(models.BPE(vocab, merges, byte_fallback=False))
    t.normalizer = normalizers.NFC()
    split = Regex(
        r"(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+"
    )
    t.pre_tokenizer = pre_tokenizers.Sequence(
        [
            pre_tokenizers.Split(split, behavior="isolated"),
            pre_tokenizers.ByteLevel(add_prefix_space=False, use_regex=False),
        ]
    )
    t.decoder = decoders.ByteLevel()
    t.add_special_tokens([token for token, kind in zip(pieces, types) if kind == 3])
    t.add_tokens([token for token, kind in zip(pieces, types) if kind == 4])
    return t


def _gguf_name(name):
    shared = {"token_embd": "model.embed_tokens", "output": "lm_head", "output_norm": "model.norm"}
    layer = {
        "attn_q": "self_attn.q_proj",
        "attn_k": "self_attn.k_proj",
        "attn_v": "self_attn.v_proj",
        "attn_output": "self_attn.o_proj",
        "attn_norm": "input_layernorm",
        "ffn_norm": "post_attention_layernorm",
        "ffn_up": "mlp.up_proj",
        "ffn_down": "mlp.down_proj",
        "ffn_gate": "mlp.gate_proj",
    }
    parts = name.split(".")
    if len(parts) == 2 and parts[0] in shared:
        return shared[parts[0]] + "." + parts[1]
    if len(parts) == 4 and parts[0] == "blk" and parts[2] in layer:
        return f"model.layers.{parts[1]}.{layer[parts[2]]}.{parts[3]}"
    raise ValueError(f"Unsupported GGUF tensor {name}")


class Qwen:
    def __init__(self, directory, device="cpu"):
        self.device = torch.device(device)
        self.dtype = torch.float32 if self.device.type == "cpu" else torch.float16
        if self.device.type == "cpu":
            torch.set_num_threads(min(6, torch.get_num_threads()))
        path = Path(directory)
        self.w = {}
        if path.is_file():
            self._from_gguf(path)
        else:
            self._from_safetensors(path)
        c = self.c
        self.context = c["max_position_embeddings"]
        self.heads = c["num_attention_heads"]
        self.kv_heads = c["num_key_value_heads"]
        self.dim = c.get("head_dim") or c["hidden_size"] // self.heads
        self.layers = c["num_hidden_layers"]
        self.eps = c["rms_norm_eps"]
        self.bos = c.get("bos_token_id")
        eos = c["eos_token_id"]
        self.eos = set(eos if isinstance(eos, list) else [eos])
        self.output = (
            self.w["model.embed_tokens.weight"]
            if c.get("tie_word_embeddings")
            else self.w["lm_head.weight"]
        )
        self.blocks = []
        for i in range(self.layers):
            prefix = f"model.layers.{i}."
            w = {k[len(prefix) :]: v for k, v in self.w.items() if k.startswith(prefix)}
            # Fuse independent projections to reduce dispatches per token.
            for dst, names in (
                ("qkv", ("self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj")),
                ("gate_up", ("mlp.gate_proj", "mlp.up_proj")),
            ):
                for suffix in (".weight", ".bias"):
                    if names[0] + suffix in w:
                        w[dst + suffix] = torch.cat([w.pop(n + suffix) for n in names], dim=0)
                        for n in names:
                            del self.w[prefix + n + suffix]
            self.blocks.append(w)
        rope = c.get("rope_parameters") or c.get("rope_scaling") or {}
        if rope.get("rope_type", rope.get("type", "default")) != "default":
            raise ValueError("This Qwen backend expects standard RoPE")
        base = rope.get("rope_theta", c.get("rope_theta", 10000))
        self.freq = base ** (
            -torch.arange(0, self.dim, 2, device=self.device, dtype=torch.float32) / self.dim
        )

    def _from_safetensors(self, path):
        self.c = json.loads((path / "config.json").read_text())
        if self.c["model_type"] != "qwen2" or self.c.get("use_sliding_window"):
            raise ValueError("Use a Qwen2 checkpoint without sliding-window attention")
        self.tokenizer = Tokenizer.from_file(str(path / "tokenizer.json"))
        files = sorted(path.glob("model-*-of-*.safetensors")) or [path / "model.safetensors"]
        for f in files:
            with safe_open(f, framework="pt", device="cpu") as weights:
                for name in weights.keys():
                    w = weights.get_tensor(name)
                    if not w.is_floating_point():
                        raise ValueError("Expected unquantized safetensors")
                    self.w[name] = w.to(device=self.device, dtype=self.dtype)

    def _from_gguf(self, path):
        from gguf import GGUFReader, dequantize

        r = GGUFReader(path)
        if r.fields["general.architecture"].contents() != "qwen2":
            raise ValueError("GGUF backend supports Qwen2, including R1-Distill-Qwen")
        self.tokenizer = _gguf_tokenizer(r.fields)
        self.c = {"model_type": "qwen2", "tie_word_embeddings": True}
        for name, field in {
            "num_attention_heads": "attention.head_count",
            "num_key_value_heads": "attention.head_count_kv",
            "hidden_size": "embedding_length",
            "num_hidden_layers": "block_count",
            "rope_theta": "rope.freq_base",
            "max_position_embeddings": "context_length",
            "rms_norm_eps": "attention.layer_norm_rms_epsilon",
        }.items():
            self.c[name] = r.fields["qwen2." + field].contents()
        for kind in ("bos", "eos"):
            self.c[kind + "_token_id"] = r.fields[f"tokenizer.ggml.{kind}_token_id"].contents()
        for tensor in r.tensors:
            name = _gguf_name(tensor.name)
            if name == "lm_head.weight":
                self.c["tie_word_embeddings"] = False
            shape = tuple(map(int, reversed(tensor.shape)))
            storage = torch.empty(shape, dtype=self.dtype, device=self.device)
            for start in range(0, shape[0], 2048):
                rows = slice(start, start + 2048)
                source = dequantize(tensor.data[rows], tensor.tensor_type)
                storage[rows].copy_(torch.from_numpy(np.array(source, dtype=np.float32, copy=True)))
            self.w[name] = storage

    def state(self, capacity):
        if not 0 < capacity <= self.context:
            raise ValueError("Cache capacity outside model context")
        return DeviceState(
            torch.empty(
                (self.layers, 2, self.kv_heads, capacity, self.dim),
                device=self.device,
                dtype=self.dtype,
            )
        )

    @torch.inference_mode()
    def block(self, tokens, states, *, all_logits=False):
        batch = len(states)
        if not batch or len(tokens) != batch:
            raise ValueError("One token block per cache required")
        past = states[0].position
        n = len(tokens[0])
        end = past + n
        if not n or any(s.position != past or s.kv.shape[-2] < end for s in states):
            raise ValueError("Blocks must start at the same position and fit in the cache")
        ids = torch.tensor(tokens, dtype=torch.long, device=self.device)
        x = F.embedding(ids, self.w["model.embed_tokens.weight"])
        phase = (
            torch.arange(past, end, device=self.device, dtype=torch.float32)[:, None]
            * self.freq[None, :]
        )
        cos, sin = phase.cos().to(self.dtype), phase.sin().to(self.dtype)

        def rotate(v):
            a, b = v.chunk(2, dim=-1)
            return torch.cat((a * cos - b * sin, a * sin + b * cos), dim=-1)

        def norm(v, gain):
            return F.rms_norm(v.float(), (v.shape[-1],), eps=self.eps).to(self.dtype) * gain

        mask = None
        if past and n > 1:
            mask = (
                torch.arange(end, device=self.device)[None, :]
                <= torch.arange(past, end, device=self.device)[:, None]
            )
        for i, w in enumerate(self.blocks):
            v = norm(x, w["input_layernorm.weight"])
            fused = F.linear(v, w["qkv.weight"], w.get("qkv.bias"))
            q, k, v = torch.split(
                fused, [h * self.dim for h in (self.heads, self.kv_heads, self.kv_heads)], dim=-1
            )
            q = rotate(q.reshape(batch, n, self.heads, self.dim).transpose(1, 2))
            k = rotate(k.reshape(batch, n, self.kv_heads, self.dim).transpose(1, 2))
            v = v.reshape(batch, n, self.kv_heads, self.dim).transpose(1, 2)
            for j, state in enumerate(states):
                state.kv[i, 0, :, past:end].copy_(k[j])
                state.kv[i, 1, :, past:end].copy_(v[j])
            cache = (
                states[0].kv[i : i + 1, :, :, :end]
                if batch == 1
                else torch.stack([s.kv[i, :, :, :end] for s in states])
            )
            k, v = cache.unbind(dim=1)
            repeat = self.heads // self.kv_heads
            values = F.scaled_dot_product_attention(
                q,
                k.repeat_interleave(repeat, dim=1),
                v.repeat_interleave(repeat, dim=1),
                attn_mask=mask,
                is_causal=(past == 0 and n > 1),
            )
            x = x + F.linear(
                values.transpose(1, 2).reshape(batch, n, -1), w["self_attn.o_proj.weight"]
            )
            v = norm(x, w["post_attention_layernorm.weight"])
            gate, up = F.linear(v, w["gate_up.weight"]).chunk(2, dim=-1)
            x = x + F.linear(F.silu(gate) * up, w["mlp.down_proj.weight"])
        for state in states:
            state.position = end
        y = norm(x if all_logits else x[:, -1], self.w["model.norm.weight"])
        return F.linear(y, self.output).float().cpu().numpy()

    def advance(self, ids, states):
        groups = {}
        for index, s in enumerate(states):
            groups.setdefault(s.position, []).append(index)
        result = [None] * len(states)
        for members in groups.values():
            rows = self.block([[int(ids[i])] for i in members], [states[i] for i in members])
            for i, row in zip(members, rows):
                result[i] = row
        return np.stack(result)
