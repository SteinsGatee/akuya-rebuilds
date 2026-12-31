"""Compare a local Qwen2 GGUF with an independent llama.cpp CPU reference."""

import argparse
import json
from pathlib import Path
from urllib.request import Request, urlopen

import numpy as np

from qwen import Qwen

PROMPTS = [
    "The capital of France is",
    "春天来了，花园里",
    "def fibonacci(n):\n    ",
    "What is 2+2?",
]


def compare(path, device, port):
    def post(endpoint, **params):
        data = json.dumps(params).encode()
        with urlopen(
            Request(
                f"http://127.0.0.1:{port}/{endpoint}", data, {"Content-Type": "application/json"}
            ),
            timeout=180,
        ) as response:
            return json.load(response)

    model = Qwen(path, device)
    hits = total = top5 = 0
    for prompt in PROMPTS:
        ids = [model.bos] + model.tokenizer.encode(prompt).ids
        assert ids == post("tokenize", content=prompt, add_special=True)["tokens"], (
            "Tokenization mismatch"
        )
        answer = post(
            "completion",
            prompt=prompt,
            temperature=0.0,
            n_predict=16,
            return_tokens=True,
            n_probs=5,
            cache_prompt=False,
        )
        tokens = answer["tokens"]
        inputs = ids + tokens[:-1]
        predicted = model.block([inputs], [model.state(len(inputs))], all_logits=True)[
            0, len(ids) - 1 :
        ]
        state = model.state(len(inputs))
        first = model.block([ids], [state])[0]
        rest = [model.advance([token], [state])[0] for token in tokens[:-1]]
        incremental = np.stack([first, *rest])
        assert np.isfinite(incremental).all() and np.isfinite(predicted).all()
        same = int(np.sum(predicted.argmax(1) == incremental.argmax(1)))
        score = int(np.sum(predicted.argmax(1) == tokens))
        print(f"{prompt!r}  tokens {len(tokens)}  block/step {same}  reference {score}")
        for step, (row, options) in enumerate(zip(predicted, answer["completion_probabilities"])):
            expected = options["id"]
            pick = int(row.argmax())
            top5 += int(expected in np.argpartition(-row, 4)[:5])
            if expected != pick:
                ref = [(p["id"], round(p["logprob"], 4)) for p in options["top_logprobs"]]
                print(
                    f" step={step} target={expected} picked={pick} local_gap={row[pick] - row[expected]:.5f} reference={ref}"
                )
        hits += score
        total += len(tokens)
    print(f"Teacher-forced top-1 agreement on {device}: {hits}/{total}, top-5: {top5}/{total}")
    if hits < 0.95 * total:
        raise AssertionError("Top-1 agreement below 95%")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gguf", type=Path)
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--device", choices=("cpu", "cuda", "mps"), default="cpu")
    args = parser.parse_args()
    compare(args.gguf, args.device, args.port)
