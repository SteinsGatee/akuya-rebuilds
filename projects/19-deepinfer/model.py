"""Incremental CPU inference. No model repository code is executed."""

import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from safetensors import safe_open
from tokenizers import Tokenizer

MINI = Path(__file__).resolve().parent / "mini"


def generation_ids(config, folder):
    # Some distillations ship a generic model config and a corrected BOS
    # in the separate generation config. Do not duplicate a tokenizer BOS.
    file = Path(folder) / "generation_config.json"
    explicit = json.loads(file.read_text()) if file.is_file() else {}
    bos = explicit.get("bos_token_id", config.get("bos_token_id"))
    eos = explicit.get("eos_token_id", config["eos_token_id"])
    return bos, set(eos if isinstance(eos, list) else [eos])


def softmax(x):
    weights = np.exp(x - np.max(x, axis=-1, keepdims=True))
    return weights / weights.sum(axis=-1, keepdims=True)


def silu(x):
    return x / (1 + np.exp(-np.clip(x, -80, 80)))


def rotary(x, cos, sin, pairs):
    """MLA rotates adjacent components. Qwen uses first and second halves."""
    if pairs:
        a, b = x[..., ::2], x[..., 1::2]
    else:
        a, b = np.split(x, 2, axis=-1)
    u, v = a * cos - b * sin, a * sin + b * cos
    if pairs:
        return np.stack((u, v), axis=-1).reshape(x.shape)
    return np.concatenate((u, v), axis=-1)


def frequencies(c, dim):
    rope = c.get("rope_parameters") or c.get("rope_scaling") or {}
    theta = rope.get("rope_theta", c.get("rope_theta", 10000))
    base = theta ** (-np.arange(0, dim, 2, dtype=np.float64) / dim)
    kind = rope.get("rope_type", rope.get("type", "default"))
    if kind == "default":
        return base, 1.0, 1.0
    if kind != "yarn":
        raise ValueError("Supported RoPE types: default, yarn")
    factor = float(rope["factor"])
    size = rope["original_max_position_embeddings"]

    def index(turns):
        return dim * math.log(size / (turns * 2 * math.pi)) / (2 * math.log(theta))

    lo = max(0, math.floor(index(rope.get("beta_fast", 32))))
    hi = min(dim - 1, math.ceil(index(rope.get("beta_slow", 1))))
    ramp = np.clip((np.arange(dim // 2) - lo) / max(0.001, hi - lo), 0, 1)

    def scale(k):
        return 1 if factor <= 1 else 1 + 0.1 * k * math.log(factor)

    extra = scale(rope.get("mscale_all_dim", 0))
    return (
        base * (1 - ramp + ramp / factor),
        scale(rope.get("mscale", 1)) / extra,
        extra * extra,
    )


@dataclass
class State:
    kv: np.ndarray
    position: int = 0

    @property
    def bytes_per_token(self):
        return self.kv.nbytes // self.kv.shape[1]

    def snapshot(self, length):
        return self.kv[:, :length].copy()

    def restore(self, saved):
        self.position = saved.shape[1]
        self.kv[:, : self.position] = saved


class Model:
    def __init__(self, directory=MINI):
        directory = Path(directory)
        self.c = c = json.loads((directory / "config.json").read_text())
        self.tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        if c["model_type"] not in ("deepseek_v2", "qwen2") or c.get("hidden_act", "silu") != "silu":
            raise ValueError("Expected a DeepSeek-V2 or Qwen2 SiLU checkpoint")
        if c.get("use_sliding_window") or c.get("attention_bias") or c.get("quantization_config"):
            raise ValueError("Sliding windows, MLA biases and quantized weights are unsupported")
        if (
            c.get("topk_method", "greedy") not in ("greedy", "group_limited_greedy")
            or c.get("scoring_func", "softmax") != "softmax"
        ):
            raise ValueError("Expected a greedy, softmax MoE router")
        if c.get("norm_topk_prob"):
            raise ValueError("Only non-renormalized routing is supported")
        self.mla = c["model_type"] == "deepseek_v2"
        self.heads = h = c["num_attention_heads"]
        self.layers = c["num_hidden_layers"]
        self.context = c["max_position_embeddings"]
        self.bos, self.eos = generation_ids(c, directory)
        if self.mla:
            self.rank = c["kv_lora_rank"]
            self.rope = c["qk_rope_head_dim"]
            self.width = self.rank + self.rope
            self.nope = c["qk_nope_head_dim"]
            self.value = c["v_head_dim"]
            d = self.nope + self.rope
        else:
            self.groups = c["num_key_value_heads"]
            self.rope = d = c.get("head_dim") or c["hidden_size"] // h
            self.width = 2 * self.groups * d
        self.omega, self.amplitude, scale = frequencies(c, self.rope)
        self.scale = np.float32(scale / math.sqrt(d))
        self.w = {}
        paths = sorted(directory.glob("model-*-of-*.safetensors"))
        for path in paths or [directory / "model.safetensors"]:
            with safe_open(path, framework="np") as archive:
                types = {archive.get_slice(k).get_dtype() for k in archive.keys()}
                if not types.issubset({"F16", "F32", "BF16"}):
                    raise ValueError(f"Expected F16, BF16 or F32 tensors in {path.name}")
                if "BF16" not in types:
                    for k in archive.keys():
                        self.w[k] = archive.get_tensor(k).astype(np.float32, copy=False)
                    continue
            # NumPy has no native BF16. Torch is needed only to import such a shard.
            with safe_open(path, framework="pt", device="cpu") as archive:
                for k in archive.keys():
                    self.w[k] = archive.get_tensor(k).float().numpy()
        self.embed = self.w["model.embed_tokens.weight"]
        self.output = self.embed if c.get("tie_word_embeddings") else self.w["lm_head.weight"]
        self.blocks = []
        for i in range(self.layers):
            prefix = f"model.layers.{i}."
            self.blocks.append(
                {key[len(prefix) :]: a for key, a in self.w.items() if key.startswith(prefix)}
            )

    def state(self, capacity):
        if not 1 <= capacity <= self.context:
            raise ValueError(f"Sequence length must fit within {self.context} tokens")
        return State(np.empty((self.layers, capacity, self.width), np.float32))

    def norm(self, x, gain):
        rms = np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + self.c["rms_norm_eps"])
        return x / rms * gain

    @staticmethod
    def history(states, layer, current):
        length = max(s.position for s in states) + 1
        if len(states) == 1:
            s = states[0]
            s.kv[layer, s.position] = current[0]
            return s.kv[layer : layer + 1, :length]
        kv = np.zeros((len(states), length, current.shape[-1]), dtype=current.dtype)
        for i, s in enumerate(states):
            s.kv[layer, s.position] = current[i]
            kv[i, : s.position + 1] = s.kv[layer, : s.position + 1]
        return kv

    def latent_attention(self, w, x, states, layer, cos, sin, mask):
        # Absorb W_k into the queries and W_v into the output. The persistent
        # cache holds one latent vector and one rotary key per token per layer.
        b, h, r, n = len(x), self.heads, self.rank, self.nope
        if "self_attn.q_proj.weight" in w:
            q = x @ w["self_attn.q_proj.weight"].T
        else:
            low = self.norm(
                x @ w["self_attn.q_a_proj.weight"].T,
                w["self_attn.q_a_layernorm.weight"],
            )
            q = low @ w["self_attn.q_b_proj.weight"].T
        q = q.reshape(b, h, -1)
        q_pos = rotary(q[:, :, n:], cos, sin, True)
        fused = x @ w["self_attn.kv_a_proj_with_mqa.weight"].T
        z = self.norm(fused[:, :r], w["self_attn.kv_a_layernorm.weight"])
        key = rotary(fused[:, None, r:], cos, sin, True)[:, 0, :]
        memory = self.history(states, layer, np.concatenate((z, key), axis=1))
        up = w["self_attn.kv_b_proj.weight"].reshape(h, n + self.value, r)
        q_latent = np.einsum("bhd,hdr->bhr", q[:, :, :n], up[:, :n])
        q_full = np.concatenate((q_latent, q_pos), axis=-1)
        att = softmax((q_full @ memory.transpose(0, 2, 1)) * self.scale + mask)
        values = np.einsum("bhr,hvr->bhv", att @ memory[:, :, :r], up[:, n:])
        return values.reshape(b, -1) @ w["self_attn.o_proj.weight"].T

    def grouped_attention(self, w, x, states, layer, cos, sin, mask):
        b, h, g, d = len(x), self.heads, self.groups, self.rope

        def project(kind, heads):
            name = "self_attn." + kind + "_proj"
            y = x @ w[name + ".weight"].T + w.get(name + ".bias", 0)
            return y.reshape(b, heads, d)

        q = rotary(project("q", h), cos, sin, False).reshape(b, g, h // g, d)
        k = rotary(project("k", g), cos, sin, False)
        v = project("v", g)
        now = np.stack((k, v), axis=1).reshape(b, -1)
        memory = self.history(states, layer, now).reshape(b, -1, 2, g, d)
        scores = np.einsum("bgnd,btgd->bgnt", q, memory[:, :, 0])
        att = softmax(scores * self.scale + mask[:, None])
        context = np.einsum("bgnt,btgd->bgnd", att, memory[:, :, 1])
        return context.reshape(b, -1) @ w["self_attn.o_proj.weight"].T

    def feed_forward(self, w, x):
        def mlp(v, prefix):
            gate = v @ w[prefix + "gate_proj.weight"].T
            up = v @ w[prefix + "up_proj.weight"].T
            return (silu(gate) * up) @ w[prefix + "down_proj.weight"].T

        if "mlp.gate.weight" not in w:
            return mlp(x, "mlp.")
        probabilities = softmax(x @ w["mlp.gate.weight"].T)
        k = self.c["num_experts_per_tok"]
        if self.c.get("topk_method") == "group_limited_greedy":
            groups = self.c["n_group"]
            limit = self.c["topk_group"]
            grouped = probabilities.reshape(len(x), groups, -1)
            best = np.argpartition(-grouped.max(axis=2), limit - 1, axis=1)[:, :limit]
            selected = np.zeros((len(x), groups), dtype=bool)
            np.put_along_axis(selected, best, True, axis=1)
            grouped[~selected] = 0
        ids = np.argpartition(-probabilities, k - 1, axis=-1)[:, :k]
        weights = np.take_along_axis(probabilities, ids, axis=1)
        weights *= self.c.get("routed_scaling_factor", 1.0)
        y = np.zeros_like(x)
        for expert in np.unique(ids):
            rows, slots = np.nonzero(ids == expert)
            if "mlp.experts.gate_up_proj" in w:
                gate, up = np.split(x[rows] @ w["mlp.experts.gate_up_proj"][expert].T, 2, axis=1)
                result = (silu(gate) * up) @ w["mlp.experts.down_proj"][expert].T
            else:
                result = mlp(x[rows], f"mlp.experts.{expert}.")
            y[rows] += result * weights[rows, slots, None]
        if "mlp.shared_experts.up_proj.weight" in w:
            y += mlp(x, "mlp.shared_experts.")
        return y

    def advance(self, ids, states):
        """Evaluate one token for each live sequence at its own cache offset."""
        if not states or len(states) != len(ids):
            raise ValueError("One token is required for each live request")
        pos = np.array([s.position for s in states])
        if any(s.position >= s.kv.shape[1] for s in states):
            raise ValueError("KV cache is full")
        phase = pos[:, None, None] * self.omega
        cos = (np.cos(phase) * self.amplitude).astype(np.float32)
        sin = (np.sin(phase) * self.amplitude).astype(np.float32)
        mask = np.where(
            np.arange(pos.max() + 1)[None, None, :] > pos[:, None, None], -np.inf, 0
        ).astype(np.float32)
        x = self.embed[np.asarray(ids)]
        attention = self.latent_attention if self.mla else self.grouped_attention
        for i, w in enumerate(self.blocks):
            a = self.norm(x, w["input_layernorm.weight"])
            x = x + attention(w, a, states, i, cos, sin, mask)
            y = self.norm(x, w["post_attention_layernorm.weight"])
            x = x + self.feed_forward(w, y)
        for s in states:
            s.position += 1
        return self.norm(x, self.w["model.norm.weight"]) @ self.output.T

    def block(self, tokens, states, *, all_logits=False):
        """Batched prefill / verification. Token i cannot attend to later rows."""
        b, n = len(states), len(tokens[0])
        start = states[0].position
        end = start + n
        if not n or any(s.position != start or end > s.kv.shape[1] for s in states):
            raise ValueError("Token block does not fit a common cache interval")
        x = self.embed[np.asarray(tokens)].reshape(b * n, -1)
        pos = np.arange(start, end)
        phase = pos[None, :, None, None] * self.omega
        cos = (np.cos(phase) * self.amplitude).astype(np.float32)
        sin = (np.sin(phase) * self.amplitude).astype(np.float32)
        mask = np.where(np.arange(end)[None, :] > pos[:, None], -np.inf, 0.0).astype(np.float32)
        h = self.heads
        for i, w in enumerate(self.blocks):
            t = self.norm(x, w["input_layernorm.weight"])
            if self.mla:
                r, d = self.rank, self.nope
                if "self_attn.q_proj.weight" in w:
                    q = t @ w["self_attn.q_proj.weight"].T
                else:
                    low = self.norm(
                        t @ w["self_attn.q_a_proj.weight"].T, w["self_attn.q_a_layernorm.weight"]
                    )
                    q = low @ w["self_attn.q_b_proj.weight"].T
                q = q.reshape(b, n, h, -1)
                up = w["self_attn.kv_b_proj.weight"].reshape(h, d + self.value, r)
                q_latent = np.einsum("bnhd,hdr->bnhr", q[..., :d], up[:, :d])
                q = np.concatenate((q_latent, rotary(q[..., d:], cos, sin, True)), axis=-1)
                kv = (t @ w["self_attn.kv_a_proj_with_mqa.weight"].T).reshape(b, n, -1)
                memory = np.concatenate(
                    (
                        self.norm(kv[..., :r], w["self_attn.kv_a_layernorm.weight"]),
                        rotary(kv[:, :, None, r:], cos, sin, True)[:, :, 0],
                    ),
                    axis=-1,
                )
            else:
                g, d = self.groups, self.rope

                def proj(name, heads):
                    prefix = "self_attn." + name + "_proj"
                    return (t @ w[prefix + ".weight"].T + w.get(prefix + ".bias", 0)).reshape(
                        b, n, heads, d
                    )

                q = rotary(proj("q", h), cos, sin, False).reshape(b, n, g, h // g, d)
                memory = np.stack(
                    (rotary(proj("k", g), cos, sin, False), proj("v", g)), axis=2
                ).reshape(b, n, -1)
            for j, state in enumerate(states):
                state.kv[i, start:end] = memory[j]
            mem = np.stack([s.kv[i, :end] for s in states])
            if self.mla:
                scores = np.einsum("bnhd,btd->bhnt", q, mem)
                att = softmax(scores * self.scale + mask)
                values = np.einsum("bhnt,btr->bnhr", att, mem[..., :r])
                y = np.einsum("bnhr,hvr->bnhv", values, up[:, d:])
            else:
                mem = mem.reshape(b, end, 2, g, d)
                scores = np.einsum("bnghd,btgd->bghnt", q, mem[:, :, 0])
                att = softmax(scores * self.scale + mask)
                y = np.einsum("bghnt,btgd->bnghd", att, mem[:, :, 1])
            x += y.reshape(b * n, -1) @ w["self_attn.o_proj.weight"].T
            x += self.feed_forward(w, self.norm(x, w["post_attention_layernorm.weight"]))
        for state in states:
            state.position = end
        last = x.reshape(b, n, -1)
        if not all_logits:
            last = last[:, -1]
        return self.norm(last, self.w["model.norm.weight"]) @ self.output.T


def load_model(directory, device="numpy"):
    if device == "numpy":
        if not Path(directory).is_dir():
            raise ValueError("For Qwen2 GGUF, select --device cpu, mps or cuda.")
        kind = json.loads((Path(directory) / "config.json").read_text())["model_type"]
        if kind in ("deepseek_v41", "deepseek_v41_text"):
            from flash41 import Flash41

            return Flash41(directory)
        return Model(directory)
    from qwen import Qwen

    return Qwen(directory, device)
