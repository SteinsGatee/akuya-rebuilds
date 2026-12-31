"""CPU experiments for expert dispatch and length-balanced data parallelism."""

import json
import os
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import numpy as np

from flash41 import expert
from flash_weights import Shards


class ContextShards:
    """Split keys between CPU threads and merge exact softmax partials.

    A shard returns its own logit maximum, mass and unnormalised value sum.
    The learned attention sink is counted once, in the coordinator.
    """

    def __init__(self, workers):
        if workers < 1:
            raise ValueError("At least one context worker is required")
        self.workers = workers
        self.pools = [
            ThreadPoolExecutor(1, thread_name_prefix=f"context-{i}") for i in range(workers)
        ]
        self.counts = np.zeros(workers, dtype=np.int64)
        self.offset = 0

    @staticmethod
    def _partial(query, keys):
        scores = query @ keys.T / np.sqrt(float(query.shape[1]))
        maximum = scores.max(axis=1, keepdims=True)
        weights = np.exp(scores - maximum)
        return maximum, weights.sum(axis=1, keepdims=True), weights @ keys

    def attention(self, query, keys, sink):
        if not len(keys):
            return np.zeros_like(query)
        slices = np.array_split(keys, min(self.workers, len(keys)))
        futures = []
        for i, chunk in enumerate(slices):
            lane = (self.offset + i) % self.workers
            self.counts[lane] += len(chunk)
            futures.append(self.pools[lane].submit(self._partial, query, chunk))
        # Rotate the larger partitions, always reduce in original key order.
        self.offset = (self.offset + len(keys)) % self.workers
        maximum = sink.astype(np.float64).reshape(-1, 1)
        mass = np.ones_like(maximum)
        total = np.zeros_like(query, dtype=np.float64)
        for future in futures:
            peak, weight, value = future.result()
            top = np.maximum(maximum, peak)
            left = np.exp(maximum - top)
            right = np.exp(peak - top)
            total = total * left + value * right
            mass = mass * left + weight * right
            maximum = top
        return (total / mass).astype(query.dtype)

    def close(self):
        for pool in self.pools:
            pool.shutdown()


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
