"""Compare serial and co-batched generation on the same sixteen prompts."""

import json
from statistics import median
from time import perf_counter

from engine import Engine, Request
from model import MINI, Model
from predictor import BlockDraft


def main():
    model = Model()
    data = json.loads((MINI / "eval.json").read_text())
    print("batch    draft  calls   median_ms   output_tokens/s  correct")
    for batch in [1, 4, 8, 16]:
        for draft in [None, BlockDraft(MINI / "predictor.safetensors")]:
            times = []
            for _ in range(5):
                engine = Engine(model, batch, draft=draft)
                requests = [Request(case["prompt"]) for case in data]
                before = perf_counter()
                results = engine.run(requests)
                times.append(perf_counter() - before)
            duration = median(times)
            tokens = sum(r["completion_tokens"] for r in results)
            correct = sum(r["text"] == case["expected"] for r, case in zip(results, data))
            print(
                f"{batch:5}  {('on' if draft else 'off'):>7}  {engine.calls:5}  {duration * 1000:10.2f}  {tokens / duration:16.1f}  {correct}/16"
            )


if __name__ == "__main__":
    main()
