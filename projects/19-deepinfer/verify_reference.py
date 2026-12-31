"""Optional independent forward-pass comparisons using small random checkpoints."""

import shutil
import tempfile
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import save_file
from transformers import (
    DeepseekV2Config,
    DeepseekV2ForCausalLM,
    Qwen2Config,
    Qwen2ForCausalLM,
)

from model import MINI, Model


def verify(reference, bf16=False):
    with tempfile.TemporaryDirectory() as td:
        out = Path(td)
        reference.eval()
        if bf16:
            reference.bfloat16()
        shutil.copyfile(MINI / "tokenizer.json", out / "tokenizer.json")
        reference.config.to_json_file(out / "config.json", use_diff=False)
        save_file(reference.state_dict(), out / "model.safetensors")
        cpu = Model(out)
        reference.float()
        ids = torch.tensor([[1, 3, 9, 5, 7, 2], [1, 4, 5, 6, 7, 9]])
        with torch.no_grad():
            target = reference(ids, use_cache=False).logits.numpy()
        states = [cpu.state(12), cpu.state(12)]
        result = np.stack([cpu.advance(tokens.tolist(), states) for tokens in ids.T], axis=1)
        np.testing.assert_allclose(result, target, atol=2e-5, rtol=2e-5)

        def blocked(backend, device):
            states = [backend.state(12), backend.state(12)]
            a = backend.block(ids[:, :4].tolist(), states, all_logits=True)
            b = backend.block(ids[:, 4:].tolist(), states, all_logits=True)
            values = np.concatenate([a, b], axis=1)
            tol = 0.002 if device == "mps" else 2e-5
            np.testing.assert_allclose(values, target, atol=tol, rtol=tol)
            print(device, "block prefill max error", np.max(abs(values - target)))

        blocked(cpu, "numpy")
        if reference.config.model_type == "qwen2":
            from qwen import Qwen

            blocked(Qwen(out), "cpu")
            if torch.backends.mps.is_available():
                blocked(Qwen(out, "mps"), "mps")
        print(
            reference.config.model_type,
            "BF16" if bf16 else "F32",
            "max error",
            np.max(abs(target - result)),
        )


if __name__ == "__main__":
    torch.manual_seed(42)
    torch.set_num_threads(1)
    shared = dict(
        vocab_size=38,
        hidden_size=48,
        intermediate_size=96,
        num_hidden_layers=2,
        num_attention_heads=4,
        max_position_embeddings=128,
        bos_token_id=1,
        eos_token_id=2,
        tie_word_embeddings=False,
    )
    config = Qwen2Config(**shared, num_key_value_heads=2)
    config._attn_implementation = "eager"
    verify(Qwen2ForCausalLM(config))
    verify(Qwen2ForCausalLM(config), bf16=True)
    config = DeepseekV2Config(
        **shared,
        num_key_value_heads=4,
        kv_lora_rank=12,
        q_lora_rank=24,
        first_k_dense_replace=1,
        n_routed_experts=4,
        n_shared_experts=1,
        num_experts_per_tok=2,
        qk_nope_head_dim=8,
        qk_rope_head_dim=8,
        v_head_dim=12,
        moe_intermediate_size=24,
        norm_topk_prob=False,
    )
    config._attn_implementation = "eager"
    verify(DeepseekV2ForCausalLM(config))
    config.n_group = 2
    config.topk_group = 1
    config.topk_method = "group_limited_greedy"
    verify(DeepseekV2ForCausalLM(config))
    config.rope_parameters = dict(
        rope_type="yarn",
        rope_theta=10000.0,
        factor=4.0,
        original_max_position_embeddings=32,
        beta_fast=32.0,
        beta_slow=1.0,
        mscale=0.707,
        mscale_all_dim=0.707,
    )
    verify(DeepseekV2ForCausalLM(config))
