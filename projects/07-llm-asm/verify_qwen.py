"""Compare tokenization and teacher-forced next-token decisions with llama.cpp."""
import argparse
import json
import urllib.request

import numpy as np

from qwen import Decoder, GGUF, Tokenizer, options

PROMPTS = ["The capital of France is", "春天来了，花园里", "def fibonacci(n):\n    ", "What is 2+2?"]


def check(model, decoder, port, length):
    def request(endpoint, **kwargs):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/{endpoint}",
                                     data=json.dumps(kwargs).encode("utf-8"),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as response:
            return json.load(response)

    tokenizer = Tokenizer(model.meta)
    total = hits = top5 = 0
    deltas = []
    for text in PROMPTS:
        prefix = tokenizer.prompt(text, False)
        reference = request("tokenize", content=text, add_special=True)["tokens"]
        if prefix != reference:
            raise ValueError(f"输入词号不一致 {text!r} {prefix} {reference}")
        answer = request("completion", prompt=text, temperature=0.0, cache_prompt=False,
                         n_predict=length, n_probs=5, return_tokens=True)
        choices = answer["completion_probabilities"]
        if not choices:
            raise ValueError("参考引擎没有返回 token 概率")
        correct = 0
        for ref in choices:
            logits = decoder.logits(prefix)
            ours = int(logits.argmax())
            target = ref["id"]
            logprob = float(logits[target] - np.logaddexp.reduce(logits.astype("d")))
            deltas.append(abs(logprob - ref["logprob"]))
            correct += int(ours == target)
            top5 += int(ours in {v["id"] for v in ref["top_logprobs"]})
            prefix.append(target)
        hits += correct
        total += len(choices)
        print(f"{text!r:32}  {correct}/{len(choices)}", flush=True)
    print(f"top1={hits}/{total}  reference_top5={top5}/{total}  mean_abs_logprob={np.mean(deltas):.4f}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("-n", type=int, default=16)
    args = parser.parse_args()
    model = GGUF(args.model)
    with Decoder(model, args.context, args.threads, args.engine) as worker:
        check(model, worker, args.port, args.n)
