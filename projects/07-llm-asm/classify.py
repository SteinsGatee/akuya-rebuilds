"""Train a small classification head over frozen Qwen hidden states."""
import argparse
import json
from pathlib import Path
import struct
import subprocess

import numpy as np

from qwen import GGUF, Decoder, Tokenizer, options


def train(features, labels, classes, engine, epochs):
    rows = np.asarray(features, dtype="<f4")
    y = np.asarray(labels, dtype="<u4")
    payload = struct.pack("<4I", len(rows), rows.shape[1], classes, epochs)
    result = subprocess.check_output([str(engine), "--fit"], input=payload + rows.tobytes() + y.tobytes())
    return np.frombuffer(result, dtype="<f4").reshape(classes, rows.shape[1])


def feature(decoder, tokenizer, text):
    ids = tokenizer.prompt(text, False)
    if len(ids) <= len(tokenizer.initial):
        raise ValueError("需要非空的分类文本")
    # Mean pooling prevents punctuation at the end of a message dominating the label.
    vec = np.zeros(decoder.width, dtype="f")
    for i in range(len(tokenizer.initial) + 1, len(ids) + 1):
        state = decoder.logits(ids[:i], embedding=True)
        vec += state / max(float(np.linalg.norm(state)), 1e-8)
    return vec / max(float(np.linalg.norm(vec)), 1e-8)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    options(parser)
    parser.add_argument("head", type=Path, help="保存或载入的 .npz 分类头")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--fit", type=Path, help="每行一条，类别与文本用制表符隔开")
    group.add_argument("--text", help="要分类的一条文本")
    args = parser.parse_args()
    try:
        model = GGUF(args.model)
        tok = Tokenizer(model.meta)
        engine = args.engine or Path(__file__).parent / "build" / "qengine"
        identity = model.meta["general.name"]
        with Decoder(model, args.context, args.threads, engine) as decoder:
            if args.fit:
                labels, x, y = [], [], []
                for line in args.fit.read_text(encoding="utf-8").splitlines():
                    if not line.strip():
                        continue
                    label, text = line.split("\t", 1)
                    if label not in labels:
                        labels.append(label)
                    y.append(labels.index(label))
                    x.append(feature(decoder, tok, text))
                if len(labels) < 2:
                    raise ValueError("训练数据至少需要两个类别")
                weights = train(x, y, len(labels), engine, epochs=100)
                with args.head.open("wb") as file:
                    np.savez(file, model=identity, labels=labels, weights=weights)
                correct = int((np.argmax(np.asarray(x) @ weights.T, axis=1) == y).sum())
                print(f"训练集 {correct}/{len(y)}，{len(labels)} 类，分类头 {args.head}")
            else:
                with np.load(args.head, allow_pickle=False) as head:
                    if head["model"].item() != identity:
                        raise ValueError("请使用训练时的同一份模型")
                    raw = head["weights"] @ feature(decoder, tok, args.text)
                    scores = np.exp(raw - np.max(raw))
                    best = int(raw.argmax())
                    print(json.dumps({"label": str(head["labels"][best]),
                                      "scores": dict(zip(head["labels"].tolist(), (scores / scores.sum()).tolist()))},
                                     ensure_ascii=False))
    except (ValueError, OSError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
