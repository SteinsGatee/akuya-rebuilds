"""Check the V4.1-Flash file layout and a bounded sample of weights without loading the model."""

import argparse
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from tokenizers import Tokenizer

from engram import Memory
from flash_weights import Shards
from vision41 import weight_shapes

REVISION = "314113f8a7dadb388215396ba5fbee2c610a04d6"
BASE = f"https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/resolve/{REVISION}/"
ROWS = {
    "embed.weight": 5,
    "layers.0.ffn.gate.weight": 8,
    "layers.0.attn.wkv.weight": 32,
    "layers.0.ffn.experts.0.w1.weight": 3,
    "layers.1.engram.embed.weight": 36,
    "layers.2.attn.compressor.wgate.weight": 4,
    "layers.2.attn.compressor.wkv.weight": 4,
}


def layout(config):
    """Derive the raw file names, packed dimensions and data types from the model, not the index."""
    c = config["text_config"]
    out = {}

    def put(key, *axes, dtype="BF16"):
        out[key] = (dtype, tuple(axes))

    def compressed(name, rows, cols, *, fp4=False, rowwise=False):
        put(name + ".weight", rows, cols // 2 if fp4 else cols, dtype="I8" if fp4 else "F8_E4M3")
        put(
            name + ".scale",
            rows if fp4 or rowwise else math.ceil(rows / 32),
            math.ceil(cols / 32),
            dtype="F8_E8M0",
        )

    for name, shape in weight_shapes(config).items():
        put(name, *shape)
    vocab, d, k, t = c["vocab_size"], c["hidden_size"], c["head_dim"], c["moe_intermediate_size"]
    n, groups, q, o = c["num_attention_heads"], c["o_groups"], c["q_lora_rank"], c["o_lora_rank"]
    hc = c["hc_mult"]
    count = hc * (hc + 2)
    stages, length = c["num_nextn_predict_layers"], c["num_hidden_layers"]
    for key in ("embed", "head"):
        put(key + ".weight", vocab, d)
    put("norm.weight", d)
    for i in range(length + stages):
        draft = i >= length
        prefix = f"mtp.{i - length}." if draft else f"layers.{i}."
        for phase in ("attn", "ffn"):
            put(prefix + phase + "_norm.weight", d)
            put(prefix + "hc_" + phase + "_base", count, dtype="F32")
            put(prefix + "hc_" + phase + "_scale", 3, dtype="F32")
            put(prefix + "hc_" + phase + "_fn", count, hc * d, dtype="F32")
        a = prefix + "attn."
        put(a + "attn_sink", n, dtype="F32")
        put(a + "q_norm.weight", q)
        put(a + "kv_norm.weight", k)
        compressed(a + "wkv", k, d)
        compressed(a + "wq_a", q, d)
        compressed(a + "wq_b", n * k, q)
        compressed(a + "wo_a", groups * o, n * k // groups)
        compressed(a + "wo_b", d, groups * o)
        ix = c["index_head_dim"]
        if i in c["kv_source_layer_ids"]:
            put(a + "compressor.norm.weight", k)
            put(a + "compressor.wkv.weight", k, d)
            if c["compress_ratios"][i] > 1:
                put(a + "compressor.wgate.weight", k, d)
            put(a + "indexer.wk.weight", ix, k)
            put(a + "indexer.k_norm.weight", ix)
        if i in c["index_source_layer_ids"]:
            compressed(a + "indexer.wq_b", ix * c["index_n_heads"], q)
            put(a + "indexer.weights_proj.weight", c["index_n_heads"], d)
        if i in c["engram_layer_ids"]:
            h = c["engram_head_dim"]
            table = c["engram_num_embeddings"][c["engram_layer_ids"].index(i)]
            compressed(prefix + "engram.embed", table, h, rowwise=True)
            compressed(
                prefix + "engram.wkv",
                (hc + 1) * d,
                h * c["engram_n_heads"] * (c["engram_max_ngram_size"] - 1),
            )
            for key in ("q_weight", "k_weight"):
                put(prefix + "engram." + key, hc, d)
        f = prefix + "ffn."
        experts = c["dspark_n_routed_experts" if draft else "n_routed_experts"]
        put(f + "gate.weight", experts, d)
        for bias in ("bias", "bias_vl"):
            put(f + "gate." + bias, experts, dtype="F32")
        for j in range(experts + 1):
            expert = f + (f"experts.{j}." if j < experts else "shared_experts.")
            for key, dims in (("w1", (t, d)), ("w2", (d, t)), ("w3", (t, d))):
                compressed(expert + key, *dims, fp4=j < experts)
    compressed("mtp.0.main_proj", d, d * len(c["dspark_target_layer_ids"]))
    put("mtp.0.main_norm.weight", d)
    last = f"mtp.{stages - 1}."
    rank = c["dspark_markov_rank"]
    put(last + "norm.weight", d)
    put(last + "confidence_head.proj.weight", 1, d + rank)
    for key in ("embed", "head"):
        put(last + "markov_head." + key + ".weight", vocab, rank)
    return out


def check_layout(config, index, headers):
    required = layout(config)
    mapping = index["weight_map"]
    if required.keys() != mapping.keys():
        raise ValueError(
            "Unexpected index layout: " + str(sorted(required.keys() ^ mapping.keys())[:4])
        )
    size, names = 0, set()
    for file, entries in headers.items():
        for name, meta in entries.items():
            if name == "__metadata__":
                continue
            if name in names or mapping.get(name) != file:
                raise ValueError(f"Unexpected or duplicate entry {file}: {name}")
            names.add(name)
            code, dims = required[name]
            start, end = meta["data_offsets"]
            bytes_per = {"BF16": 2, "F32": 4}.get(code, 1)
            if (meta["dtype"], tuple(meta["shape"])) != (code, dims) or end - start != math.prod(
                dims
            ) * bytes_per:
                raise ValueError(f"{name} expected {code} {dims} but found {meta}")
            size += end - start
    if names != set(mapping) or size != index["metadata"]["total_size"]:
        raise ValueError("Incomplete headers")
    return {"shards": len(headers), "tensor_headers": len(names), "declared_bytes": size}


def compare_rows(directory):
    """Independent binary decoding: integer fields and powers of two, including E2M1 signed zero."""
    import torch
    from safetensors.torch import load_file

    raw = load_file(str(Path(directory) / "model.safetensors"))
    weights = Shards(directory)
    verified = 0
    for name, count in ROWS.items():
        x = raw[name]
        scale = name.removesuffix(".weight") + ".scale"
        if scale in raw:
            b = x.view(torch.uint8).numpy()
            if ".experts." in name:
                code = np.stack([b % 16, b // 16], axis=2).reshape(count, -1)
                m, e, bias, height = 1, 2, 1, 1
            else:
                code = b
                m, e, bias, height = 3, 4, 7, (1 if ".engram." in name else 32)
            power = (code.astype(np.int32) >> m) % (1 << e)
            magnitude = (power != 0) + (code % (1 << m)) / (1 << m)
            expected = np.ldexp(magnitude, np.maximum(power, 1) - bias)
            expected[code >> (e + m) == 1] *= -1
            exponents = raw[scale].view(torch.uint8).numpy().astype(np.int32) - 127
            rows, cols = np.indices(expected.shape)
            expected = np.ldexp(expected, exponents[rows // height, cols // 32])
        else:
            expected = (x.view(torch.uint16).numpy().astype(np.uint32) << 16).view(np.float32)
        actual = weights.rows(name, list(range(count)))
        if not np.isfinite(actual).all():
            raise ValueError(f"Nonfinite weights in {name}")
        np.testing.assert_array_equal(actual, expected, err_msg=name)
        np.testing.assert_array_equal(weights[name], actual, err_msg=name)
        verified += actual.size
    return {"matrices": len(ROWS), "rows": sum(ROWS.values()), "exact_values": verified}


def audit(directory):
    """Read metadata first. Restrict all data reads to the listed rows, including in remote mode."""
    import torch
    from safetensors.torch import save_file

    def read(name, start=0, length=None):
        if Path(name).name != name:
            raise ValueError("Expected a checkpoint basename")
        limit = length or 16 * 1024**2
        if directory:
            with (directory / name).open("rb") as fd:
                fd.seek(start)
                result = fd.read(limit)
        else:
            span = ["--range", f"{start}-{start + length - 1}"] if length else []
            result = subprocess.check_output(
                ["curl", "-fsSL", "--max-filesize", str(max(65536, limit)), *span, BASE + name]
            )
        if length is not None and len(result) != length:
            raise ValueError(f"Unexpected range length for {name}")
        return result

    config = json.loads(read("config.json"))
    index = json.loads(read("model.safetensors.index.json"))
    tok = Tokenizer.from_str(read("tokenizer.json").decode())
    memory = Memory(config["text_config"], tok)
    mapping = index["weight_map"]

    def get_header(name):
        size = int.from_bytes(read(name, 0, 8), "little")
        if not 0 < size < 2**20:
            raise ValueError("Invalid header length")
        return name, (8 + size, json.loads(read(name, 8, size)))

    with ThreadPoolExecutor(3) as workers:
        info = dict(workers.map(get_header, sorted(set(mapping.values()))))
    report = check_layout(config, index, {k: h for k, (_, h) in info.items()})
    report["normalized_vocabulary"] = int(max(memory.mapping)) + 1
    dtypes = {
        "BF16": torch.bfloat16,
        "I8": torch.int8,
        "F8_E4M3": torch.float8_e4m3fn,
        "F8_E8M0": torch.float8_e8m0fnu,
    }
    sample = {}

    def sample_rows(name, n):
        file = mapping[name]
        offset, header = info[file]
        entry = header[name]
        first, last = entry["data_offsets"]
        rows, cols = entry["shape"]
        buf = bytearray(read(file, offset + first, (last - first) // rows * n))
        sample[name] = torch.frombuffer(buf, dtype=dtypes[entry["dtype"]]).reshape(n, cols)

    for name, count in ROWS.items():
        sample_rows(name, count)
        scale = name.removesuffix(".weight") + ".scale"
        if scale in mapping:
            sample_rows(
                scale, count if ".engram." in name or ".experts." in name else math.ceil(count / 32)
            )
    with TemporaryDirectory() as out:
        save_file(sample, str(Path(out) / "model.safetensors"))
        report.update(compare_rows(out))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--directory", type=Path)
    source.add_argument(
        "--public",
        action="store_true",
        help="Fetch pinned public headers and sample rows only via curl",
    )
    print(json.dumps(audit(parser.parse_args().directory), indent=2))
