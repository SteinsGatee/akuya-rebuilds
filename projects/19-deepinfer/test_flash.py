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
from model import MINI, generation_ids, load_model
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

    def test_generation_overrides(self):
        default = {"bos_token_id": 0, "eos_token_id": 3}
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(generation_ids(default, folder), (0, {3}))
            (Path(folder) / "generation_config.json").write_text(
                json.dumps({"bos_token_id": 4, "eos_token_id": [2, 3]})
            )
            self.assertEqual(generation_ids(default, folder), (4, {2, 3}))

    def test_engram_row_scales(self):
        table = np.ones((36, 64), np.float32)
        scales = np.arange(1, 73, dtype=np.float32).reshape(36, 2)
        layer = "layers.1.engram.embed"
        with tempfile.TemporaryDirectory() as folder:
            save_file(
                {
                    layer + ".weight": table,
                    layer + ".scale": scales,
                    "dense.weight": table,
                    "dense.scale": scales[:2],
                },
                Path(folder) / "model.safetensors",
            )
            weights = Shards(folder)
            expected = scales.repeat(32, axis=1)
            np.testing.assert_array_equal(weights[layer + ".weight"], expected)
            np.testing.assert_array_equal(
                weights.rows(layer + ".weight", [35, 1, 32]), expected[[35, 1, 32]]
            )
            self.assertEqual(weights.rows("dense.weight", [35])[0, -1], 4)
            with self.assertRaises(ValueError):
                dequant8(table, scales)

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

    def test_dspark_window_and_markov(self):
        model = load_model(self.root)
        head = model.enable_dspark()
        state = model.state(128)
        prompt = [1] + [3 + j % 20 for j in range(63)]
        model.block([prompt], [state])
        actual, logits, scores = head.predict(state, 4)
        np.testing.assert_array_equal(actual, logits.argmax(-1))
        self.assertEqual(scores.shape, (5,))
        self.assertTrue(np.isfinite(logits).all() and np.isfinite(scores).all())
        np.testing.assert_array_equal(head.expert_load.sum(-1), [5, 5, 5])
        snapshot = state.snapshot(state.position)
        # The uncommitted suffix includes irrelevant speculative tokens.
        model.block([[15] * 16], [state])
        state.position -= 16
        clone = model.state(256)
        clone.restore(snapshot)
        for cache in [state, clone]:
            shifted, check, metric = head.predict(cache, 4)
            self.assertEqual(shifted, actual)
            np.testing.assert_array_equal(check, logits)
            np.testing.assert_array_equal(metric, scores)
        # An isolated rank-one correction can select a prescribed second token.
        original = load_file(self.root / "model.safetensors")
        original["model.mtp.2.markov_head.head.weight"][:] = 0
        original["model.mtp.2.markov_head.head.weight"][10, 0] = 100
        original["model.mtp.2.markov_head.embed.weight"][:, 0] = 1
        with tempfile.TemporaryDirectory() as td:
            dest = Path(td)
            save_file(original, dest / "model.safetensors")
            model.w = Shards(dest)
            self.assertEqual(head.predict(state, 4)[0], [10] * 5)

    def test_dspark_rollback_and_cache(self):
        m = load_model(self.root)
        base = Engine(load_model(self.root))
        fast = Engine(m, draft=m.enable_dspark(), chunk=3)
        for seed, temp in enumerate([0.0, 0.85]):

            def requests():
                return [
                    Request(text, 11, temperature=temp, seed=seed)
                    for text in ("花溪的图书：", "临海的鲜花：")
                ]

            self.assertEqual(fast.run(requests()), base.run(requests()))
        self.assertGreater(fast.stats.draft_tokens, 0)
        self.assertGreater(fast.stats.rollbacks, 0)
        self.assertEqual(fast.stats.cached_tokens, 12)

    def test_image_chat_cache_and_isolation(self):
        import base64
        import io
        import threading
        from urllib.error import HTTPError
        from urllib.request import Request as HTTPRequest
        from urllib.request import urlopen

        from serve import create_server
        from test_vision41 import picture

        stream = io.BytesIO()
        picture().save(stream, format="PNG")
        url = "data:image/png;base64," + base64.b64encode(stream.getvalue()).decode()
        m = load_model(self.root)
        srv = create_server(m, 0, 2, chunk=2, draft=m.enable_dspark())
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        endpoint = f"http://127.0.0.1:{srv.server_port}/v1/chat/completions"

        def send(image, extra=None):
            content = [
                {"type": "text", "text": "花溪"},
                {"type": "image_url", "image_url": {"url": image}},
                {"type": "text", "text": "图书"},
            ]
            body = {
                "messages": [{"role": "user", "content": content}],
                "max_tokens": 3,
                **(extra or {}),
            }
            data = HTTPRequest(
                endpoint, json.dumps(body).encode(), {"Content-Type": "application/json"}
            )
            with urlopen(data, timeout=10) as reply:
                return json.load(reply)

        try:
            a = send(url)
            b = send(url)
            direct = Engine(load_model(self.root)).run(
                [Request("<｜User｜>花溪<image>图书<｜Assistant｜>", 3, images=[picture()])]
            )[0]
            self.assertEqual(a["choices"], b["choices"])
            self.assertEqual(a["usage"]["prompt_tokens"], direct["prompt_tokens"])
            self.assertEqual(a["choices"][0]["message"]["content"], direct["text"])
            self.assertEqual(srv.worker.engine.stats.cached_tokens, 0)
            self.assertEqual(srv.worker.engine.prefixes.used, 0)
            for bad, body in [
                ("file:///test.png", {}),
                ("https://example.org/test.png", {}),
                ("data:image/png;base64,EAA=", {}),
                (url, {"images": ["local.png"]}),
            ]:
                with self.assertRaises(HTTPError) as error:
                    send(bad, body)
                self.assertEqual(error.exception.code, 400)
        finally:
            srv.shutdown()
            srv.worker.close()
            srv.server_close()
            thread.join()

    def test_balanced_attention_partitions(self):
        from model import softmax
        from parallel import ContextShards

        pool = ContextShards(3)
        self.addCleanup(pool.close)
        rng = np.random.default_rng(48)
        q = rng.normal(size=(4, 8)).astype(np.float32)
        for size in (1, 2, 5, 7, 17, 29, 128):
            keys = rng.normal(size=(size, 8)).astype(np.float32)
            sink = np.array([[-800], [800], [1.2], [0]], np.float32)
            direct = softmax(np.column_stack([q @ keys.T / np.sqrt(8), sink]))[:, :-1] @ keys
            np.testing.assert_allclose(pool.attention(q, keys, sink), direct, atol=2e-6)
            self.assertLessEqual(np.ptp(pool.counts), 1)
        inputs = [[1, 4, 7, 23, 11, 32, 5, 8, 9, 12, 21]]
        m = load_model(self.root)
        target = m.block(inputs, [m.state(32)], all_logits=True)
        m.context_shards = pool
        measured = m.block(inputs, [m.state(32)], all_logits=True)
        np.testing.assert_allclose(measured, target, atol=1e-5)
        self.assertLessEqual(np.ptp(pool.counts), 1)

    def test_mask_vs_bounded_consumer_replay(self):
        # The long path still computes every masked-away decoder token. The short
        # path computes the same shared latent timeline but omits those layers.
        m = load_model(self.root)
        head = m.enable_dspark()
        for length in (1, 21, 22, 23, 73, 98):
            inputs = [1] + [i % 43 + 3 for i in range(length - 1)]
            mask, compact = m.state(length + 32), m.state(length + 32)
            start = m.prepare_prompt(mask, length)
            self.assertEqual(start, m.prepare_prompt(compact, length))
            reference = m.block([inputs], [mask], all_logits=True)[0, start:]
            before = m.expert_load.copy()
            saved = m.prime_sources(inputs[:start], compact)
            result = m.block([inputs[start:]], [compact], all_logits=True)[0]
            np.testing.assert_allclose(result, reference, atol=1e-6)
            self.assertEqual(saved, 2 * max(length - 22, 0))
            calls = (m.expert_load - before).sum(1) // 2
            np.testing.assert_array_equal(calls, [length] * 4 + [length - start] * 2)
            self.assertEqual(head.predict(mask, 4)[0], head.predict(compact, 4)[0])
            wrong = [11, 24, 30, 32, 29]
            m.block([wrong], [compact])
            compact.position = length
            for token in (29, 19, 24):
                a = m.advance([token], [mask])
                b = m.advance([token], [compact])
                np.testing.assert_allclose(b, a, atol=1e-6)
        with self.assertRaises(ValueError):
            m.prime_sources([1], compact)

    def test_compact_scheduler_with_seeded_sampling(self):
        from engine import Sequence

        m = load_model(self.root)
        m.compact = True
        jobs = Engine(m, draft=m.enable_dspark(), chunk=4)
        text = "花溪的图书：" * 11
        tokens = Sequence(m, Request(text, 6)).ids
        cut = max(0, len(tokens) - 22)
        a = jobs.run([Request(text, 6, temperature=0.6, seed=17), Request("临海", 4)])[0]
        self.assertEqual(jobs.stats.skipped_layer_tokens, cut * 2)
        b = Engine(m, chunk=17).run([Request(text, 6, temperature=0.6, seed=17)])[0]
        self.assertEqual(a, b)
        self.assertNotIn(tokens[:-1], jobs.prefixes.data)
