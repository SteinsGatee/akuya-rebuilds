"""Compare a local R1-Distill-Qwen safetensors checkpoint to Transformers on identical prefixes."""

import argparse
import gc
import json
from pathlib import Path

import numpy as np
import torch
from tokenizers import Tokenizer
from transformers import Qwen2ForCausalLM

from engine import Engine, Request, Sequence
from qwen import Qwen
from verify_gguf import PROMPTS


@torch.inference_mode()
def reference(folder, device):
    # Keep only one model live. The teacher takes cached, autoregressive steps,
    # while the independent student also runs the entire input as one block.
    dtype = torch.float32 if device == "cpu" else torch.float16
    model = (
        Qwen2ForCausalLM.from_pretrained(
            folder,
            dtype=dtype,
            attn_implementation="sdpa",
            use_safetensors=True,
            local_files_only=True,
            trust_remote_code=False,
        )
        .to(device)
        .eval()
    )
    bos = model.generation_config.bos_token_id
    tok = Tokenizer.from_file(str(folder / "tokenizer.json"))
    records = []
    for prompt in PROMPTS:
        ids = tok.encode(prompt, add_special_tokens=False).ids
        if bos is not None and ids[:1] != [bos]:
            ids.insert(0, bos)
        tokens = torch.tensor([ids], device=device)
        positions = []
        past = None
        for _ in range(16):
            out = model(input_ids=tokens, cache=past, use_cache=True)
            past = out.cache
            last = out.logits[0, -1].float().cpu().numpy().copy()
            positions.append(last)
            tokens = torch.tensor([[int(last.argmax())]], device=device)
        records.append((prompt, ids, np.stack(positions)))
    return records


def structured(model):
    """Replay the same mixed requests in reverse order against the warmed cache."""
    schema = {
        "type": "object",
        "properties": {"capital": {"type": "string", "enum": ["Paris", "London", "Tokyo"]}},
        "additionalProperties": False,
        "required": ["capital"],
    }
    cases = [
        dict(prompt="The capital of France is", max_tokens=1),
        dict(prompt="中国的首都是", max_tokens=4, options=["北京", "上海", "南京"]),
        dict(
            prompt="The capital of Japan is",
            max_tokens=12,
            so_args=dict(schema_type="regex", schema=" (Tokyo|Paris|London)"),
        ),
        dict(
            prompt="The capital of France is",
            max_tokens=12,
            so_args=dict(schema_type="ebnf", schema='root ::= " Paris" | " Tokyo" | " Berlin"'),
        ),
        dict(
            prompt="Complete this JSON with the capital of France:",
            max_tokens=32,
            so_args=dict(schema_type="json_schema", schema=schema),
        ),
    ]
    engine = Engine(model, chunk=16)
    initial = engine.run(Request(**opts) for opts in cases)
    replay = engine.run(Request(**opts) for opts in reversed(cases))
    if initial != replay[::-1] or not engine.stats.cached_tokens:
        raise AssertionError("Cold and warm batch results differ or the cache was unused")
    values = [r["text"].strip() for r in initial]
    if values[:4] != ["Paris", "北京", "Tokyo", "Paris"] or json.loads(values[4]) != {
        "capital": "Paris"
    }:
        raise AssertionError(values)
    return {"mixed_requests": len(initial), "reused_tokens": engine.stats.cached_tokens}


def compare(folder, device):
    torch.set_num_threads(4)
    records = reference(folder, device)
    gc.collect()
    if device == "mps":
        torch.mps.empty_cache()
    elif device == "cuda":
        torch.cuda.empty_cache()
    student = Qwen(folder, device)
    total = block_hits = step_hits = same = top5 = 0
    distances = []
    for prompt, ids, scores in records:
        seq = Sequence(student, Request(prompt, 16))
        if list(seq.ids) != ids:
            raise AssertionError("Prompt tokenization differs")
        next_ids = scores.argmax(1)
        inputs = ids + next_ids[:-1].tolist()
        size = len(inputs)
        block = student.block([inputs], [student.state(size)], all_logits=True)[0, len(ids) - 1 :]
        cache = student.state(size)
        rows = [student.block([ids], [cache])[0]]
        for tok in next_ids[:-1]:
            rows.append(student.advance([int(tok)], [cache])[0])
        step = np.stack(rows)
        if not all(np.isfinite(a).all() for a in (scores, block, step)):
            raise ValueError("Nonfinite scores")
        same += int((block.argmax(1) == step.argmax(1)).sum())
        block_hits += int((block.argmax(1) == next_ids).sum())
        step_hits += int((step.argmax(1) == next_ids).sum())
        top5 += int((np.argpartition(-block, 4, axis=1)[:, :5] == next_ids[:, None]).any(1).sum())
        distances.append(np.abs(scores - block))
        total += len(rows)
    differences = np.stack(distances)
    result = dict(
        device=device,
        positions=total,
        block_top1=block_hits,
        incremental_top1=step_hits,
        block_top5=top5,
        block_vs_step=same,
        mean_absolute_error=float(differences.mean()),
        max_absolute_error=float(differences.max()),
    )
    result.update(structured(student))
    print(json.dumps(result, indent=2), flush=True)
    if min(step_hits, block_hits, same) < 0.95 * total or top5 != total:
        raise AssertionError("Expected at least 95% top-1 and all reference tokens in the top five")
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("--device", choices=("cpu", "mps", "cuda"), default="cpu")
    args = p.parse_args()
    compare(args.folder, args.device)
