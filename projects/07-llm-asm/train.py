"""Train a one-head causal decoder. Each input line is a separate sequence."""
import argparse
from pathlib import Path

import numpy as np

WIDTH = 16
CTX = 32


def read_lines(path):
    lines = [line for line in path.read_bytes().splitlines() if line]
    chars = bytes(sorted(set(b"".join(lines))))
    if not lines or max(map(len, lines)) >= CTX or any(not 32 <= c <= 126 for c in chars):
        raise ValueError("use nonempty printable ASCII lines of at most 31 characters")
    return lines, b"\0" + chars


def model(v):
    d = WIDTH
    rng = np.random.default_rng(21)

    def matrix(rows, cols):
        return rng.normal(0, 0.16, (rows, cols)).astype("f")

    return {
        "embed": matrix(v, d), "pos": matrix(CTX, d),
        "wq": matrix(d, d), "wk": matrix(d, d), "wv": matrix(d, d),
        "up": matrix(d, d * 2), "down": matrix(d * 2, d),
        "head": matrix(d, v),
    }


def softmax(x):
    e = np.exp(x - x.max(axis=-1, keepdims=True))
    return e / e.sum(axis=-1, keepdims=True)


def last_two(x):
    return x.swapaxes(-1, -2)


def forward(p, tokens):
    n = tokens.shape[1]
    x = p["embed"][tokens] + p["pos"][:n]
    q, k, v = (x @ p[name] for name in ("wq", "wk", "wv"))
    scores = q @ last_two(k) / 4
    scores[:, np.triu(np.ones((n, n), dtype=bool), 1)] = -np.inf
    a = softmax(scores)
    h = x + a @ v
    z = np.maximum(h @ p["up"], 0)
    y = h + z @ p["down"]
    return y @ p["head"], (x, q, k, v, a, h, z, y)


def loss_and_gradient(p, tokens, labels, mask):
    logits, (x, q, k, v, a, h, z, y) = forward(p, tokens)
    prob = softmax(logits)
    indices = (*np.indices(labels.shape), labels)
    loss = -np.log(prob[indices][mask]).mean()
    prob[indices] -= 1
    dl = prob * (mask[..., None].astype(prob.dtype) / int(mask.sum()))

    def weight_grad(src, grad):
        return (last_two(src) @ grad).sum(axis=0)

    grads = {"head": weight_grad(y, dl)}
    dy = dl @ p["head"].T
    grads["down"] = weight_grad(z, dy)
    dz = (dy @ p["down"].T) * (z > 0)
    grads["up"] = weight_grad(h, dz)
    dh = dy + dz @ p["up"].T
    da = dh @ last_two(v)
    ds = a * (da - (da * a).sum(axis=-1, keepdims=True)) / 4
    dx = dh.copy()
    for name, gradient in (("wq", ds @ k), ("wk", last_two(ds) @ q),
                           ("wv", last_two(a) @ dh)):
        grads[name] = weight_grad(x, gradient)
        dx += gradient @ p[name].T
    grads["pos"] = np.zeros_like(p["pos"])
    grads["pos"][:tokens.shape[1]] = dx.sum(axis=0)
    grads["embed"] = np.zeros_like(p["embed"])
    np.add.at(grads["embed"], tokens, dx)
    return float(loss), grads


def train(lines, vocab, steps):
    n = max(map(len, lines)) + 1
    tokens = np.zeros((len(lines), n + 1), dtype=int)
    mask = np.zeros((len(lines), n), dtype=bool)
    for row, line in enumerate(lines):
        tokens[row, 1:1 + len(line)] = [vocab.index(c) for c in line]
        mask[row, :1 + len(line)] = True
    p = model(len(vocab))
    first = {k: np.zeros_like(t) for k, t in p.items()}
    second = {k: np.zeros_like(t) for k, t in p.items()}
    for i in range(1, steps + 1):
        loss, grads = loss_and_gradient(p, tokens[:, :-1], tokens[:, 1:], mask)
        if i == 1 or i == steps:
            print(f"step {i:3d}    loss {loss:.4f}")
        for name, g in grads.items():
            m, s = first[name], second[name]
            m *= 0.9
            m += 0.1 * g
            s *= 0.999
            s += 0.001 * g * g
            p[name] -= 0.018 * (m / (1 - 0.9**i)) / (np.sqrt(s / (1 - 0.999**i)) + 1e-8)
    return p


def generate(p, vocab, prefix):
    tokens = [0]
    text = bytearray()
    for step in range(CTX):
        logits, _ = forward(p, np.array([tokens]))
        token = vocab.index(prefix[step]) if step < len(prefix) else int(logits[0, -1].argmax())
        if not token:
            break
        text.append(vocab[token])
        tokens.append(token)
    return bytes(text)


def export(p, vocab, prefix):
    if len(prefix) >= CTX or any(c not in vocab for c in prefix):
        raise ValueError("the prompt must fit the context and vocabulary")
    inc = [f"%define D {WIDTH}", f"%define T {CTX}", f"%define V {len(vocab)}",
           "alphabet: db " + ",".join(map(str, vocab)),
           "prompt: db " + ",".join(map(str, prefix + b"\0"))]
    data = bytearray()
    for name, a in p.items():
        inc.append(f"{name} equ weights + {len(data)}")
        rows = a if name in ("embed", "pos") else a.T
        data.extend(rows.astype("<f4").tobytes())
    inc.extend(["align 16, db 0", 'weights: incbin "build/weights.bin"'])
    Path("build").mkdir(exist_ok=True)
    Path("build/weights.bin").write_bytes(data)
    Path("build/model.inc").write_text("\n".join(inc) + "\n", encoding="ascii")
    print(f"{len(data) // 4} parameters, {len(data)} bytes, {len(vocab)} tokens")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("corpus", type=Path, nargs="?", default=Path("corpus.txt"))
    parser.add_argument("--prompt", default="sky")
    parser.add_argument("--steps", type=int, default=240)
    args = parser.parse_args()
    if args.steps <= 0:
        parser.error("steps must be positive")
    text, alphabet = read_lines(args.corpus)
    params = train(text, alphabet, args.steps)
    prompt = args.prompt.encode("ascii")
    export(params, alphabet, prompt)
    print("prediction", generate(params, alphabet, prompt).decode("ascii"))
