"""Learned multi-position proposals with a token-transition correction.

Training uses public task examples and a local teacher. Inference is NumPy;
the target network always decides which tokens are emitted.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file, save_file

from model import MINI, Model, silu, softmax


class BlockDraft:
    def __init__(self, path):
        self.w = load_file(path)
        self.v = len(self.w["transition"])

    def propose(self, seq, limit):
        if limit < 1:
            return []
        logits = seq.last_scores
        if logits.shape != (self.v,):
            raise ValueError("Draft and target vocabularies differ")
        last = seq.generated[-1]
        hidden = silu(self.w["project"] @ logits + self.w["embed"][last])
        proposals = (self.w["blocks"] @ hidden).reshape(-1, self.v)
        conf = self.w["confidence"] @ hidden
        result = []
        for frame, score in zip(proposals[:limit], conf):
            p = softmax(frame + self.w["transition"][last])
            last = int(np.argmax(p))
            if score < 0 or p[last] < 0.55:
                break
            result.append(last)
        return result


def train(path):
    import torch
    from torch import nn

    torch.set_num_threads(1)
    torch.manual_seed(13)
    model = Model()
    vocab = len(model.output)
    width, steps = 64, 5
    data = json.loads((MINI / "eval.json").read_text())
    records = []
    for row in data:
        if row["heldOut"]:
            continue
        reply = row["expected"]
        for q, a in (
            (row["prompt"], reply),
            (
                row["prompt"] + "JSON",
                json.dumps(
                    {"gate": reply[:2], "care": reply[-3:-1]},
                    separators=(",", ":"),
                    ensure_ascii=False,
                ),
            ),
        ):
            src = [model.bos] + model.tokenizer.encode(q).ids
            output = model.tokenizer.encode(a).ids + [min(model.eos)]
            logits = model.block([src + output[:-1]], [model.state(128)], all_logits=True)[0]
            for i, token in enumerate(output[:-1]):
                target = (output[i + 1 : i + steps + 1] + [-100] * steps)[:steps]
                records.append((logits[len(src) + i - 1], token, target))
    inputs = torch.from_numpy(np.stack([r[0] for r in records]))
    initial = torch.tensor([r[1] for r in records])
    target = torch.tensor([r[2] for r in records])
    previous = torch.cat((initial[:, None], target[:, :-1].clamp(min=0)), dim=1)
    net = nn.ModuleDict(
        {
            "project": nn.Linear(vocab, width, bias=False),
            "embed": nn.Embedding(vocab, width),
            "blocks": nn.Linear(width, vocab * steps, bias=False),
            "transition": nn.Embedding(vocab, vocab),
            "confidence": nn.Linear(width, steps, bias=False),
        }
    )
    optimizer = torch.optim.AdamW(net.parameters(), lr=0.008)
    for _ in range(120):
        features = nn.functional.silu(net["project"](inputs) + net["embed"](initial))
        logits = net["blocks"](features).view(-1, steps, vocab) + net["transition"](previous)
        loss = nn.functional.cross_entropy(logits.flatten(0, 1), target.flatten())
        truth = (logits.detach().argmax(-1) == target).float()
        reliability = nn.functional.binary_cross_entropy_with_logits(
            net["confidence"](features.detach()), truth
        )
        optimizer.zero_grad()
        (loss + reliability).backward()
        optimizer.step()
    save_file({k: layer.weight.detach().numpy() for k, layer in net.items()}, path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    train(parser.parse_args().output)
