"""Portable V4.1 reference path. No vendor-specific kernels.

Dense projections use NumPy. Compressed vectors, per-layer sliding windows,
two-level retrieval and hyper-connections remain explicit for inspection.
"""

import json
from dataclasses import dataclass
from math import sqrt
from pathlib import Path

import numpy as np
from tokenizers import Tokenizer

from engram import Memory
from flash_weights import Shards
from model import frequencies, silu, softmax


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -80, 80)))


def permutation(logits, steps, eps):
    """Alternating row/column normalization of the positive residual matrix."""
    result = softmax(logits) + eps
    for i in range(steps):
        if i:
            result /= result.sum(-1, keepdims=True) + eps
        result /= result.sum(-2, keepdims=True) + eps
    return result


def best(scores, k):
    return np.argsort(-scores, kind="stable")[:k]


def candidates(scores, block, count):
    extra = (-len(scores)) % block
    values = np.pad(scores, (0, extra), constant_values=-np.inf).reshape(-1, block).max(1)
    values[-1] = np.inf
    keep = best(values, count)
    return np.isin(np.arange(len(scores)) // block, keep)


def turn(x, omega, pos):
    # Only the tail carries position, shared across the key and query heads.
    z = x.copy()
    width = len(omega) * 2
    angle = omega * pos
    a, b = x[..., -width::2], x[..., 1 - width :: 2]
    co, si = np.cos(angle), np.sin(angle)
    z[..., -width::2] = co * a - si * b
    z[..., 1 - width :: 2] = si * a + co * b
    return z


@dataclass
class Frozen:
    length: int
    buffers: dict

    @property
    def nbytes(self):
        return sum(a.nbytes for a in self.buffers.values())


class FlashState:
    # Keep just enough raw history for verification of a draft of up to
    # sixteen tokens. Compressed history is shared between layer consumers.
    def __init__(self, c, capacity):
        self.capacity = capacity
        self.image_positions = {}
        self.position = 0
        self.replay_from = 0
        self.span = min(
            capacity,
            max(c["sliding_window"], max(c["compress_ratios"]), c.get("engram_max_ngram_size", 1))
            + 17,
        )
        self.buffers = {"tokens": np.zeros(self.span, np.int64)}
        self.sources = {}
        d = c["head_dim"]
        self.buffers["windows"] = np.empty((c["num_hidden_layers"], self.span, d), np.float32)
        for i in c["kv_source_layer_ids"]:
            ratio = c["compress_ratios"][i]
            self.sources[i] = ratio
            self.buffers["pool", i] = np.empty((self.span, 2, d), np.float32)
            self.buffers["latent", i] = np.empty((capacity // ratio, d), np.float32)
            self.buffers["index", i] = np.empty(
                (capacity // ratio, c["index_head_dim"]), np.float32
            )

    @property
    def bytes_per_token(self):
        return sum(a.nbytes for a in self.buffers.values()) / self.capacity

    def snapshot(self, length):
        out = {}
        for name, data in self.buffers.items():
            if isinstance(name, tuple) and name[0] in ("latent", "index"):
                out[name] = data[: length // self.sources[name[1]]].copy()
            else:
                # Make the snapshot independent of the destination ring size.
                start = max(0, length - self.span + 1)
                axis = 1 if name == "windows" else 0
                out[name] = data.take(np.arange(start, length) % self.span, axis=axis)
        return Frozen(length, out)

    def restore(self, saved):
        self.position = saved.length
        for key, data in saved.buffers.items():
            if key == "windows":
                inds = np.arange(self.position - data.shape[1], self.position) % self.span
                self.buffers[key][:, inds, :] = data
            elif isinstance(key, tuple) and key[0] in ("latent", "index"):
                self.buffers[key][: len(data)] = data
            else:
                inds = np.arange(self.position - len(data), self.position) % self.span
                self.buffers[key][inds] = data


def expert(weights, name, x, limit):
    gate = weights[name + ".w1.weight"] @ x
    up = weights[name + ".w3.weight"] @ x
    if limit > 0:
        gate = gate.clip(max=limit)
        up = up.clip(-limit, limit)
    return weights[name + ".w2.weight"] @ (silu(gate) * up)


class Flash41:
    def __init__(self, directory):
        folder = Path(directory)
        config = json.loads((folder / "config.json").read_text())
        c = config.get("text_config", config)
        self.c = c
        self.config = config
        self.context = c["max_position_embeddings"]
        self.bos = config["bos_token_id"]
        self.eos = {config["eos_token_id"]}
        self.tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        self.w = Shards(folder)
        self.memory = Memory(c, self.tokenizer) if c.get("engram_layer_ids") else None
        self.eps = c["rms_norm_eps"]
        self.window = c["sliding_window"]
        self.hc = c["hc_mult"]
        self.d = c["head_dim"]
        self.heads = c["num_attention_heads"]
        self.groups = c["o_groups"]
        self.layers = c["num_hidden_layers"]
        self.kv_sources = c["kv_source_layer_ids"]
        self.ix_sources = c["index_source_layer_ids"]
        self.angles = []
        self.expert_load = np.zeros((self.layers, c["n_routed_experts"]), np.int64)
        self.retrieved = 0
        self.parallel = None
        self.context_shards = None
        self.compact = False
        self.boundary = c.get("n_prefill_layer", max(self.kv_sources, default=-1) + 1)
        self.draft_head = None
        for i in range(self.layers):
            ratio = c["compress_ratios"][i]
            theta = c["compress_rope_theta"] if ratio else c["rope_theta"]
            rp = c.get("rope_scaling") if ratio else None
            if rp:
                rp = {**rp, "rope_theta": theta}
            self.angles.append(
                frequencies({"rope_theta": theta, "rope_scaling": rp}, c["qk_rope_head_dim"])[0]
            )
        missing = [i for i in self.kv_sources if i not in self.ix_sources]
        if missing:
            raise ValueError(f"KV source has no indexer: {missing}")

    def state(self, capacity):
        if not 0 < capacity <= self.context:
            raise ValueError("Invalid cache capacity")
        state = FlashState(self.c, capacity)
        if self.draft_head:
            self.draft_head.allocate(state)
        return state

    def prepare_prompt(self, state, prompt_length):
        """Restrict late-layer local attention to a bounded final rectangle."""
        if state.position or not 0 < prompt_length <= state.capacity:
            raise ValueError("Configure replay before consuming any prompt tokens")
        if self.boundary <= max(self.kv_sources, default=-1) or self.boundary >= self.layers:
            raise ValueError("The compact boundary must follow the last shared KV source")
        state.replay_from = max(0, prompt_length - state.span)
        return state.replay_from

    def prime_sources(self, tokens, state):
        if state.position + len(tokens) > state.replay_from:
            raise ValueError("Only compacted prompt positions may skip decoder layers")
        for token in tokens:
            self._one(token, state, source_only=True)
        return (self.layers - self.boundary) * len(tokens)

    def enable_dspark(self):
        from dspark import DSpark

        self.draft_head = DSpark(self)
        return self.draft_head

    def expand_images(self, token_ids, images):
        if not self.config.get("vision_config"):
            raise ValueError("Checkpoint has no vision tower")
        from vision41 import Vision41

        return Vision41(self.config, self.w).expand(token_ids, images)

    def bind_images(self, state, token_ids, images):
        if state.position:
            raise ValueError("Bind images before processing the prompt")
        tokens, embeddings = self.expand_images(token_ids, images)
        if len(tokens) > state.capacity:
            raise ValueError("The image span exceeds capacity")
        state.image_positions = embeddings
        return tokens

    def normalize(self, x, prefix):
        return (
            x
            * self.w[prefix + ".weight"]
            / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + self.eps)
        )

    def _mix(self, x, tag):
        k = self.hc
        vec = x.ravel()
        mix = (self.w[tag + "_fn"] @ vec) / np.sqrt(np.mean(vec * vec) + self.eps)
        base = self.w[tag + "_base"]
        scale = self.w[tag + "_scale"]
        eps = self.c["hc_eps"]
        a = sigmoid(mix[:k] * scale[0] + base[:k]) + eps
        b = 2 * sigmoid(mix[k : 2 * k] * scale[1] + base[k : 2 * k])
        mat = (mix[2 * k :] * scale[2] + base[2 * k :]).reshape(k, k)
        return a, b, permutation(mat, self.c["hc_sinkhorn_iters"], eps)

    def _recall(self, h, i, state):
        positions = self.memory.rows(i, state.buffers["tokens"], state.position)
        name = f"layers.{i}.engram."
        table = self.w.rows(name + "embed.weight", positions)
        vectors = (self.w[name + "wkv.weight"] @ table.ravel()).reshape(self.hc + 1, -1)
        key = vectors[:-1]
        weights = self.w[name + "q_weight"] * self.w[name + "k_weight"]
        similarity = (h * key * weights).sum(-1) / (
            np.sqrt(np.mean(h * h, axis=-1) + self.eps)
            * np.sqrt(np.mean(key * key, axis=-1) + self.eps)
            * sqrt(key.shape[1])
        )
        confidence = sigmoid(np.copysign(np.sqrt(np.maximum(abs(similarity), 1e-6)), similarity))
        return h + confidence[:, None] * vectors[-1]

    def _compress(self, i, tag, x, s, ratio):
        p = s.position
        slot = p % s.span
        frame = s.buffers["pool", i]
        frame[slot, 0] = self.w[tag + "compressor.wkv.weight"] @ x
        if ratio > 1:
            frame[slot, 1] = self.w[tag + "compressor.wgate.weight"] @ x
        if (p + 1) % ratio:
            return
        anchor = p + 1 - ratio
        if ratio == 1:
            z = frame[slot, 0]
        else:
            items = frame[np.arange(anchor, p + 1) % s.span]
            z = np.sum(items[:, 0] * softmax(items[:, 1].T).T, axis=0)
        latent = self.normalize(z, tag + "compressor.norm")
        k = self.normalize(self.w[tag + "indexer.wk.weight"] @ latent, tag + "indexer.k_norm")
        s.buffers["latent", i][p // ratio] = turn(latent, self.angles[i], anchor)
        s.buffers["index", i][p // ratio] = turn(k, self.angles[i], anchor)

    def _retrieve(self, i, tag, x, qlow, s, shared):
        c = self.c
        if i in s.sources:
            self._compress(i, tag, x, s, s.sources[i])
            shared["source"] = i
        owner = shared["source"]
        count = (s.position + 1) // s.sources[owner]
        if not count:
            return np.empty((0, self.d), np.float32)
        if i in self.ix_sources:
            heads, width = c["index_n_heads"], c["index_head_dim"]
            key = s.buffers["index", owner][:count]
            q = (self.w[tag + "indexer.wq_b.weight"] @ qlow).reshape(heads, width)
            q = turn(q, self.angles[i], s.position)
            gain = self.w[tag + "indexer.weights_proj.weight"] @ x
            score = gain @ np.maximum(q @ key.T, 0) / sqrt(heads * width)
            if i == c.get("candidate_source_layer_id", -1):
                shared["blocks"] = candidates(
                    score, c["candidate_block_size"], c["candidate_topk_blocks"]
                )
            elif "blocks" in shared:
                score = np.where(shared["blocks"], score, -np.inf)
            keys = best(score, c["index_topk"])
            shared["selected"] = np.sort(keys[np.isfinite(score[keys])])
        self.retrieved += len(shared["selected"])
        return s.buffers["latent", owner][shared["selected"]]

    def _attend(self, x, i, tag, s, shared):
        p = s.position
        omega = self.angles[i]
        low = self.normalize(self.w[tag + "wq_a.weight"] @ x, tag + "q_norm")
        queries = turn((self.w[tag + "wq_b.weight"] @ low).reshape(self.heads, self.d), omega, p)
        fresh = self.normalize(self.w[tag + "wkv.weight"] @ x, tag + "kv_norm")
        ring = s.buffers["windows"][i]
        ring[p % s.span] = turn(fresh, omega, p)
        start = max(0, p + 1 - self.window)
        if i >= self.boundary and p >= s.replay_from:
            start = max(start, s.replay_from)
        ks = ring[np.arange(start, p + 1) % s.span]
        if self.c["compress_ratios"][i]:
            ks = np.concatenate((ks, self._retrieve(i, tag, x, low, s, shared)))
        return self.attention_output(tag, queries, ks, omega, p)

    def attention_output(self, tag, queries, ks, omega, p):
        null = self.w[tag + "attn_sink"].reshape(-1, 1)
        if self.context_shards:
            attended = self.context_shards.attention(queries, ks, null)
        else:
            scores = queries @ ks.T / sqrt(self.d)
            prob = softmax(np.concatenate([scores, null], axis=1))[:, :-1]
            attended = prob @ ks
        heads = turn(attended, omega, -p).reshape(self.groups, -1)
        matrices = self.w[tag + "wo_a.weight"].reshape(self.groups, self.c["o_lora_rank"], -1)
        features = np.einsum("gij,gj->gi", matrices, heads)
        return self.w[tag + "wo_b.weight"] @ features.ravel()

    def _mlp(self, x, i, tag, visual=False):
        c = self.c
        scores = (self.w[tag + "gate.weight"] @ x) / c.get("gate_temp", 1.0)
        if c["scoring_func"] == "sqrtsoftplus":
            scores = np.sqrt(np.logaddexp(0, scores))
        elif c["scoring_func"] == "sigmoid":
            scores = sigmoid(scores)
        else:
            scores = softmax(scores)
        bias = "gate.bias_vl" if visual and tag + "gate.bias_vl" in self.w else "gate.bias"
        draft = i >= self.layers
        k = c["dspark_num_experts_per_tok" if draft else "num_experts_per_tok"]
        ids = best(scores + self.w[tag + bias], k)
        if draft:
            self.draft_head.expert_load[i - self.layers, ids] += 1
        else:
            self.expert_load[i, ids] += 1
        weights = scores[ids]
        if c.get("norm_topk_prob", True) and len(ids) > 1:
            weights = weights / (weights.sum() + 1e-20)
        weights = weights * c["routed_scaling_factor"]
        limit = c.get("swiglu_limit", 0)
        common = expert(self.w, tag + "shared_experts", x, limit)
        tasks = [(tag + f"experts.{idx}", x, limit) for idx in ids]
        if self.parallel:
            parts = self.parallel.evaluate(tasks)
        else:
            parts = [expert(self.w, *task) for task in tasks]
        return common + weights @ np.stack(parts)

    def _one(self, tok, s, *, source_only=False):
        if s.position >= s.capacity:
            raise ValueError("KV cache is full")
        is_image = s.position in s.image_positions
        s.buffers["tokens"][s.position % s.span] = -1 if is_image else tok
        value = (
            s.image_positions[s.position][None] if is_image else self.w.rows("embed.weight", [tok])
        )
        hidden = np.repeat(value, self.hc, axis=0)
        mix = np.zeros(self.hc, np.float32)
        mix[0] = 1
        shared = {}
        taps = []
        for i in range(self.boundary if source_only else self.layers):
            if not is_image and self.memory and i in self.memory.tables:
                hidden = self._recall(hidden, i, s)
            if not source_only and self.draft_head and i in self.draft_head.targets:
                taps.append(hidden.mean(axis=0))
            layer = f"layers.{i}."
            for phase in ("attn", "ffn"):
                next_mix, gain, transfer = self._mix(hidden, layer + "hc_" + phase)
                x = self.normalize(mix @ hidden, layer + phase + "_norm")
                tag = layer + phase + "."
                y = (
                    self._attend(x, i, tag, s, shared)
                    if phase == "attn"
                    else self._mlp(x, i, tag, is_image)
                )
                hidden = transfer.T @ hidden + gain[:, None] * y
                mix = next_mix
        if taps:
            self.draft_head.remember(s, np.concatenate(taps))
        s.position += 1
        if not source_only:
            return self.normalize(mix @ hidden, "norm")

    def advance(self, ids, states):
        if not len(ids) or len(ids) != len(states):
            raise ValueError("One token per request required")
        return (
            np.stack([self._one(tok, s) for tok, s in zip(ids, states)]) @ self.w["head.weight"].T
        )

    def block(self, tokens, states, *, all_logits=False):
        outputs = []
        for row, s in zip(tokens, states):
            steps = [self._one(t, s) for t in row]
            outputs.append(np.stack(steps) if all_logits else steps[-1])
        return np.stack(outputs) @ self.w["head.weight"].T
