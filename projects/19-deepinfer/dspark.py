"""V4.1 draft blocks with independent sliding windows and a Markov output correction."""

import numpy as np

from flash41 import sigmoid, turn
from model import frequencies


class DSpark:
    """Predict a whole block, then let the target verify every proposed token."""

    def __init__(self, model):
        self.model = model
        c = model.c
        self.size = c.get("dspark_block_size", 0)
        if not self.size or "mtp.0.main_proj.weight" not in model.w:
            raise ValueError("DSpark requires a V4.1 checkpoint with mtp weights")
        self.targets = c["dspark_target_layer_ids"]
        if (
            sorted(set(self.targets)) != self.targets
            or not self.targets
            or self.targets[-1] >= model.layers
        ):
            raise ValueError("Expected distinct backbone layer taps in model order")
        self.stages = c["num_nextn_predict_layers"]
        self.noise = c["dspark_noise_token_id"]
        self.omega = frequencies({"rope_theta": c["rope_theta"]}, c["qk_rope_head_dim"])[0]
        self.expert_load = np.zeros((self.stages, c["dspark_n_routed_experts"]), np.int64)

    def allocate(self, state):
        for stage in range(self.stages):
            state.buffers["draft", stage] = np.empty((state.span, self.model.d), np.float32)

    def _key(self, path, x, pos):
        model = self.model
        vector = model.normalize(model.w[path + "wkv.weight"] @ x, path + "kv_norm")
        return turn(vector, self.omega, pos)

    def remember(self, state, taps):
        # Write at the target cursor. An unaccepted suffix can be overwritten on replay.
        model = self.model
        source = model.normalize(model.w["mtp.0.main_proj.weight"] @ taps, "mtp.0.main_norm")
        for stage in range(self.stages):
            history = state.buffers["draft", stage]
            history[state.position % state.span] = self._key(
                f"mtp.{stage}.attn.", source, state.position
            )

    def _attention(self, inputs, state, stage):
        model = self.model
        path = f"mtp.{stage}.attn."
        stop = state.position
        history = state.buffers["draft", stage]
        past = np.arange(max(0, stop - model.window), stop) % state.span
        # Unlike the causal target, each draft query sees every noise position in the block.
        keys = np.concatenate(
            [history[past], [self._key(path, x, stop + j) for j, x in enumerate(inputs)]]
        )
        output = []
        for j, x in enumerate(inputs):
            q = model.normalize(model.w[path + "wq_a.weight"] @ x, path + "q_norm")
            q = (model.w[path + "wq_b.weight"] @ q).reshape(model.heads, model.d)
            q = turn(q, self.omega, stop + j)
            output.append(model.attention_output(path, q, keys, self.omega, stop + j))
        return output

    def predict(self, state, seed):
        """Return proposed token ids, Markov-adjusted scores and unsquashed confidence."""
        m = self.model
        ids = [seed] + [self.noise] * (self.size - 1)
        h = np.repeat(m.w.rows("embed.weight", ids)[:, None, :], m.hc, axis=1)
        mix = np.zeros((self.size, m.hc), np.float32)
        mix[:, 0] = 1
        for stage in range(self.stages):
            root = f"mtp.{stage}."
            for phase in ("attn", "ffn"):
                updates = [m._mix(x, root + "hc_" + phase) for x in h]
                inputs = m.normalize(np.einsum("bh,bhd->bd", mix, h), root + phase + "_norm")
                if phase == "attn":
                    values = self._attention(inputs, state, stage)
                else:
                    values = [m._mlp(x, m.layers + stage, root + "ffn.") for x in inputs]
                for j, (new_mix, gain, carry) in enumerate(updates):
                    h[j] = carry.T @ h[j] + gain[:, None] * values[j]
                    mix[j] = new_mix
        last = f"mtp.{self.stages - 1}."
        features = np.einsum("bh,bhd->bd", mix, h)
        logits = m.normalize(features, last + "norm") @ m.w["head.weight"].T
        transitions = m.w[last + "markov_head.head.weight"]
        confidence = m.w[last + "confidence_head.proj.weight"][0]
        proposed, scores = [], []
        for row, residual in zip(logits, features):
            context = m.w.rows(last + "markov_head.embed.weight", [seed])[0]
            row += transitions @ context
            scores.append(confidence @ np.concatenate([residual, context]))
            seed = int(np.argmax(row))
            proposed.append(seed)
        return proposed, logits, np.array(scores)

    def propose(self, seq, limit):
        if limit <= 0:
            return []
        ids, _, scores = self.predict(seq.cache, seq.generated[-1])
        # Keep the most likely first guess. Subsequent positions cost a target
        # verification slot and are skipped once cumulative confidence falls.
        keep = 1
        likelihood = sigmoid(scores)
        for chance in np.cumprod(likelihood)[:limit]:
            if chance < 0.5:
                break
            keep += 1
        return ids[: min(limit, keep)]
