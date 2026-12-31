"""Numerical checks for the sparse path and process boundaries."""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file, save_file

from engine import Engine, Request
from fixture41 import create
from flash41 import candidates, permutation, turn
from flash_weights import Shards, dequant4, dequant8
from model import MINI, load_model
from parallel import Experts, data_parallel


class FlashTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.tmp.name)
        create(cls.root)
        cls.model = load_model(cls.root)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_layout(self):
        packed = np.array([[0x21, 0xC5, 0x7F, 0x03]], np.uint8)
        np.testing.assert_allclose(
            dequant4(packed, np.array([[2]], np.float32)), [[1, 2, 6, -4, -12, 12, 3, 0]]
        )
        original = np.ones((34, 49), np.float32)
        z = dequant8(original, np.array([[1, 2], [4, 8]], np.float32))
        self.assertEqual(z[31, 32], 2)
        self.assertEqual(z[32, 31], 4)
        self.assertEqual(z[33, 48], 8)
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            tensor = load_file(self.root / "model.safetensors")
            mapping = {}
            for part in (0, 1):
                subset = {k: v for i, (k, v) in enumerate(tensor.items()) if i % 2 == part}
                fname = f"part-{part}.safetensors"
                save_file(subset, dest / fname)
                mapping.update({k: fname for k in subset})
            (dest / "model.safetensors.index.json").write_text(json.dumps({"weight_map": mapping}))
            multi = Shards(dest)
            np.testing.assert_array_equal(
                multi["layers.1.attn.wq_a.weight"], self.model.w["layers.1.attn.wq_a.weight"]
            )
            np.testing.assert_array_equal(
                multi.rows("embed.weight", [2, 1]), tensor["model.embed.weight"][[2, 1]]
            )

    def test_routing_and_math(self):
        x = np.random.default_rng(8).normal(size=(4, 4))
        doubly = permutation(x, 20, 1e-6)
        np.testing.assert_allclose(doubly.sum(0), 1.0, atol=5e-6)
        np.testing.assert_allclose(doubly.sum(1), 1.0, atol=5e-6)
        np.testing.assert_allclose(turn(turn(x, np.array([0.2]), 11), np.array([0.2]), -11), x)
        np.testing.assert_array_equal(
            candidates([1.0, 2.0, 5.0, 6.0, -1.0], 2, 2), [False, False, True, True, True]
        )

    def test_ring_wrap_cache_and_draft_rewind(self):
        model = self.model
        ids = [1] + [3 + i % 20 for i in range(95)]
        control = model.state(140)
        block = model.block([ids], [control], all_logits=True)[0]
        state = model.state(160)
        split = model.block([ids[:73]], [state], all_logits=True)[0]
        np.testing.assert_allclose(block[:73], split, atol=2e-5)
        snapshot = state.snapshot(72)
        clone = model.state(144)
        clone.restore(snapshot)
        model.block([[91, 92, 93, 94, 95]], [clone])
        clone.position = 72
        result = model.block([ids[72:]], [clone], all_logits=True)[0]
        np.testing.assert_allclose(block[72:], result, atol=2e-5)
        self.assertEqual(clone.buffers["windows"].shape[1], 22)
        self.assertGreater(model.retrieved, 0)
        self.assertTrue(np.isfinite(result).all())
        jobs = Engine(model)
        a = jobs.run([Request("花溪的图书：", 4)])[0]
        b = jobs.run([Request("花溪的图书：", 4)])[0]
        self.assertEqual(a, b)
        self.assertEqual(jobs.stats.cached_tokens, 6)

    def test_expert_processes(self):
        m = load_model(self.root)
        ids = [[1, 4, 7, 23, 11, 32]]
        expected = m.block(ids, [m.state(8)], all_logits=True)
        pool = Experts(self.root, 2)
        try:
            m.parallel = pool
            actual = m.block(ids, [m.state(8)], all_logits=True)
            self.assertEqual(len(pool.pids), 2)
            self.assertEqual(pool.counts, [36, 36])
            self.assertGreater(pool.reassigned, 0)
            np.testing.assert_allclose(actual, expected, atol=3e-6)
        finally:
            pool.close()

    def test_replica_order(self):
        requests = [
            json.loads(line) for line in Path("examples/requests.jsonl").read_text().splitlines()
        ]
        parallel, loads = data_parallel(MINI, requests, 2, 3)
        sequential = Engine(load_model(MINI)).run(Request(**r) for r in requests)
        self.assertEqual(parallel, sequential)
        self.assertEqual(loads[0], loads[1])
