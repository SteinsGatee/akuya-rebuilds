"""CPU experiments for expert dispatch and length-balanced data parallelism."""

import json
import os
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

from flash41 import expert
from flash_weights import Shards


def _init(root):
    global _weights
    _weights = Shards(root)


def _do(work):
    return os.getpid(), [expert(_weights, *args) for args in work]


class Experts:
    """Route selected experts to processes with local, bounded tensor caches.

    Maintain affinity when possible. Move work to the least loaded lane if a
    token selects several experts that normally belong to the same worker.
    """

    def __init__(self, model_dir, workers):
        if workers < 1:
            raise ValueError("At least one expert process is required")
        self.pools = [
            ProcessPoolExecutor(
                1, mp_context=get_context("spawn"), initializer=_init, initargs=(str(model_dir),)
            )
            for _ in range(workers)
        ]
        self.counts = [0] * workers
        self.pids = set()
        self.reassigned = 0

    def evaluate(self, tasks):
        lanes = [[] for _ in self.pools]
        for i, task in enumerate(tasks):
            owner = int(task[0].rsplit(".", 1)[1]) % len(lanes)
            lane = min(range(len(lanes)), key=lambda j: (len(lanes[j]), self.counts[j], j != owner))
            lanes[lane].append((i, task))
            self.reassigned += int(owner != lane)
            self.counts[lane] += 1
        work = [
            (batch, executor.submit(_do, [args for _, args in batch]))
            for batch, executor in zip(lanes, self.pools)
            if batch
        ]
        results = [None] * len(tasks)
        for batch, job in work:
            pid, values = job.result()
            self.pids.add(pid)
            for (i, _), v in zip(batch, values):
                results[i] = v
        return results

    def close(self):
        for lane in self.pools:
            lane.shutdown()


def _batch(folder, items, limit):
    from engine import Engine, Request
    from model import load_model

    out = Engine(load_model(folder), limit).run(Request(**params) for _, params in items)
    return [(index, result) for (index, _), result in zip(items, out)]


def data_parallel(folder, requests, replicas, batch_size):
    """Partition offline requests by token cost and restore caller order."""
    from tokenizers import Tokenizer

    tok = Tokenizer.from_file(str(Path(folder) / "tokenizer.json"))
    if replicas < 1 or not requests:
        raise ValueError("Expected replicas and requests")
    batches = [[] for _ in range(min(replicas, len(requests)))]
    loads = [0] * len(batches)
    estimates = [len(tok.encode(r["prompt"]).ids) + r.get("max_tokens", 32) for r in requests]
    for index in sorted(range(len(requests)), key=estimates.__getitem__, reverse=True):
        owner = loads.index(min(loads))
        batches[owner].append((index, requests[index]))
        loads[owner] += estimates[index]
    out = [None] * len(requests)
    with ProcessPoolExecutor(len(loads), mp_context=get_context("spawn")) as pool:
        jobs = [pool.submit(_batch, str(folder), group, batch_size) for group in batches]
        for job in jobs:
            for idx, val in job.result():
                out[idx] = val
    return out, loads


if __name__ == "__main__":
    import argparse

    from model import MINI

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="JSONL, one request per line")
    parser.add_argument("--model", default=MINI)
    parser.add_argument("--replicas", type=int, default=2)
    parser.add_argument("--batch", type=int, default=4)
    args = parser.parse_args()
    records = [json.loads(line) for line in args.input.read_text().splitlines() if line.strip()]
    results, costs = data_parallel(args.model, records, args.replicas, args.batch)
    for result in results:
        print(json.dumps(result, ensure_ascii=False))
