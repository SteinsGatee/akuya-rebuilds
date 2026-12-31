"""Generate an intentionally tiny V4.1-shaped test checkpoint, not a language model release."""

import json
import shutil
from pathlib import Path

import numpy as np
from safetensors.numpy import save_file
from tokenizers import Tokenizer

from model import MINI
from vision41 import weight_shapes


def tiny_vision(text_dim=24, image_token_id=89):
    """Return a complete config fragment and raw names for a deterministic small checkpoint."""
    cfg = {
        "image_token_id": image_token_id,
        "text_config": {"hidden_size": text_dim},
        "vision_config": {
            "model_type": "deepseek_v41_vision",
            "num_hidden_layers": 2,
            "hidden_size": 16,
            "num_attention_heads": 2,
            "intermediate_size": 20,
            "patch_size": 2,
            "rope_theta": 10000,
            "downsample_ratio": 3,
            "max_image_tokens": 64,
            "min_pixels": 0,
            "max_wh_ratio": None,
        },
    }
    rng = np.random.default_rng(416)
    weights = {}
    for name, shape in weight_shapes(cfg).items():
        values = rng.standard_normal(shape).astype(np.float32) * 0.13
        if "norm" in name:
            values += 1
        weights[name] = values
    return cfg, weights


def create(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    token = Tokenizer.from_file(str(MINI / "tokenizer.json"))
    size = token.get_vocab_size()
    d, h, k, hc = 24, 4, 8, 3
    config = dict(
        model_type="deepseek_v41_text",
        vocab_size=size,
        hidden_size=d,
        num_attention_heads=h,
        qk_rope_head_dim=4,
        head_dim=k,
        kv_source_layer_ids=[1, 3],
        index_source_layer_ids=[1, 2, 3, 4],
        compress_ratios=[0, 2, 2, 1, 1, 0],
        compress_rope_theta=160000,
        rope_theta=10000,
        rope_scaling={"rope_type": "yarn", "factor": 2, "original_max_position_embeddings": 32},
        sliding_window=5,
        candidate_source_layer_id=3,
        candidate_block_size=2,
        candidate_topk_blocks=2,
        index_n_heads=2,
        index_head_dim=6,
        index_topk=3,
        swiglu_limit=10,
        num_hidden_layers=6,
        moe_intermediate_size=18,
        n_routed_experts=4,
        n_shared_experts=1,
        num_experts_per_tok=2,
        norm_topk_prob=True,
        routed_scaling_factor=1.5,
        scoring_func="sqrtsoftplus",
        o_groups=2,
        o_lora_rank=5,
        q_lora_rank=9,
        rms_norm_eps=1e-12,
        max_position_embeddings=2048,
        hc_mult=hc,
        hc_eps=1e-6,
        hc_sinkhorn_iters=12,
        engram_layer_ids=[1],
        engram_vocab_size=23,
        engram_num_embeddings=[256],
        engram_n_heads=2,
        engram_head_dim=6,
        engram_max_ngram_size=3,
        engram_pad_token_id=2,
        num_nextn_predict_layers=3,
        dspark_block_size=5,
        dspark_noise_token_id=3,
        dspark_target_layer_ids=[3, 4, 5],
        dspark_markov_rank=6,
        dspark_n_routed_experts=3,
        dspark_num_experts_per_tok=1,
    )
    metadata = dict(model_type="deepseek_v41", text_config=config, bos_token_id=1, eos_token_id=2)
    rng = np.random.default_rng(7)
    tensors = {}

    def weight(name, *dims, constant=None):
        tensors["model." + name] = (
            np.float32(rng.standard_normal(dims) * 0.14)
            if constant is None
            else np.full(dims, constant, np.float32)
        )

    def linear(name, n, m):
        weight(name + ".weight", n, m)

    linear("embed", size, d)
    linear("head", size, d)
    weight("norm.weight", d, constant=1)
    layers = config["num_hidden_layers"]
    stages = config["num_nextn_predict_layers"]
    for i in range(layers + stages):
        root = f"layers.{i}." if i < layers else f"mtp.{i - layers}."
        tag = root + "self_attn."
        if i == 1:
            linear(root + "engram.embed", 256, 6)
            linear(root + "engram.wkv", d * (hc + 1), 24)
            for a in "qk":
                weight(root + "engram." + a + "_weight", hc, d, constant=1)
        for phase in ("attn", "ffn"):
            weight(root + phase + "_norm.weight", d, constant=1)
            total = hc * hc + 2 * hc
            weight(root + "hc_" + phase + "_base", total)
            weight(root + "hc_" + phase + "_scale", 3)
            weight(root + "hc_" + phase + "_fn", total, hc * d)
        weight(tag + "attn_sink", h)
        linear(tag + "wq_a", 9, d)
        weight(tag + "q_norm.weight", 9, constant=1)
        linear(tag + "wq_b", h * k, 9)
        linear(tag + "wkv", k, d)
        weight(tag + "kv_norm.weight", k, constant=1)
        linear(tag + "wo_a", 10, h * k // 2)
        linear(tag + "wo_b", d, 10)
        if i in config["kv_source_layer_ids"]:
            linear(tag + "compressor.wkv", k, d)
            if config["compress_ratios"][i] > 1:
                linear(tag + "compressor.wgate", k, d)
            weight(tag + "compressor.norm.weight", k, constant=1)
            linear(tag + "indexer.wk", 6, k)
            weight(tag + "indexer.k_norm.weight", 6, constant=1)
        if i in config["index_source_layer_ids"]:
            linear(tag + "indexer.wq_b", 12, 9)
            linear(tag + "indexer.weights_proj", 2, d)
        tag = root + "mlp."
        experts = config["n_routed_experts" if i < layers else "dspark_n_routed_experts"]
        linear(tag + "gate", experts, d)
        weight(tag + "gate.e_score_correction_bias", experts)
        for name in [f"experts.{j}" for j in range(experts)] + ["shared_experts"]:
            linear(tag + name + ".w1", 18, d)
            linear(tag + name + ".w2", d, 18)
            linear(tag + name + ".w3", 18, d)
    linear("mtp.0.main_proj", d, d * len(config["dspark_target_layer_ids"]))
    weight("mtp.0.main_norm.weight", d, constant=1)
    tail = f"mtp.{stages - 1}."
    rank = config["dspark_markov_rank"]
    weight(tail + "norm.weight", d, constant=1)
    linear(tail + "markov_head.embed", size, rank)
    linear(tail + "markov_head.head", size, rank)
    linear(tail + "confidence_head.proj", 1, d + rank)
    if (folder / "model.safetensors").exists():
        raise FileExistsError(folder)
    # Keep the image sentinel outside the tiny text vocabulary. On the forward
    # pass each placeholder is replaced by a vector, never an embedding lookup.
    visual, params = tiny_vision(d, image_token_id=size)
    metadata.update({k: v for k, v in visual.items() if k != "text_config"})
    tensors.update(params)
    for i in range(layers):
        weight(f"layers.{i}.mlp.gate.bias_vl", config["n_routed_experts"])
    save_file(tensors, folder / "model.safetensors")
    (folder / "config.json").write_text(json.dumps(metadata, indent=2))
    shutil.copy(MINI / "tokenizer.json", folder / "tokenizer.json")


if __name__ == "__main__":
    import argparse

    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("directory", type=Path)
    create(p.parse_args().directory)
