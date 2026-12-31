import json
import unittest
from pathlib import Path

import numpy as np

from engine import Engine, Request
from model import MINI, Model
from schedule import NGramDraft


class SchedulerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = Model()
        cls.data = json.loads((MINI / "eval.json").read_text())
        cls.args = json.loads(Path("examples/gate.json").read_text())

    def test_constraints_and_utf8(self):
        jobs = [
            Request("月湾的冰糕：", so_args={"schema_type": kind, "schema": body})
            for kind, body in [("regex", "[南北]门"), ("ebnf", 'root ::= "北门" | "南门"')]
        ]
        self.assertEqual([x["text"] for x in Engine(self.model).run(jobs)], ["南门", "南门"])
        rows = Engine(self.model).run(
            [Request(row["prompt"] + "JSON", so_args=self.args) for row in self.data]
        )
        for row, out in zip(self.data, rows):
            self.assertEqual(
                json.loads(out["text"]),
                {"gate": row["expected"][:2], "care": row["expected"][-3:-1]},
            )
            self.assertEqual(out["finish_reason"], "stop")
        with self.assertRaises(ValueError):
            Engine(self.model).submit(
                Request("花溪", so_args={"schema_type": "regex", "schema": "("})
            )
        with self.assertRaises(ValueError):
            Engine(self.model).submit(Request("花溪", top_p=0))

    def test_all_layer_cache_blocks(self):
        batch = [[1, 10, 18, 7, 9, 2], [1, 7, 9, 12, 17, 21]]
        states = [self.model.state(12) for _ in batch]
        serial = [self.model.state(12) for _ in batch]
        a = np.stack([self.model.advance(row, serial) for row in zip(*batch)], axis=1)
        b = np.concatenate(
            [
                self.model.block([s[:3] for s in batch], states, all_logits=True),
                self.model.block([s[3:] for s in batch], states, all_logits=True),
            ],
            axis=1,
        )
        np.testing.assert_allclose(a, b, atol=2e-5, rtol=2e-5)
        for s, t in zip(states, serial):
            np.testing.assert_allclose(s.kv[:, :6], t.kv[:, :6], atol=2e-5, rtol=2e-5)

    def test_cache_copy_and_eviction(self):
        engine = Engine(self.model, cache_mb=0.001, chunk=3)
        expected = []
        for i in (0, 0, 1, 0):
            case = self.data[i]
            expected.append(engine.run([Request(case["prompt"])])[0]["text"])
            self.assertEqual(expected[-1], case["expected"])
            self.assertLessEqual(engine.prefixes.used, 1048)
        self.assertEqual(engine.stats.cached_tokens, 6)
        self.assertEqual(len(engine.prefixes.data), 1)

    def test_neural_drafts_verify_every_answer(self):
        from predictor import BlockDraft

        plain = Engine(self.model, 16)
        predicted = Engine(self.model, 16, draft=BlockDraft(MINI / "predictor.safetensors"))

        def jobs():
            return [Request(x["prompt"]) for x in self.data]

        self.assertEqual(plain.run(jobs()), predicted.run(jobs()))
        self.assertGreater(predicted.stats.verified_tokens, 0)
        self.assertLess(predicted.calls, plain.calls)

    def test_speculative_rollback_matches_target(self):
        corpus = Path("examples/drafts.txt").read_text().splitlines()
        for temp in (0, 0.75):

            def inputs():
                return [
                    Request(c["prompt"], seed=i, temperature=temp, top_k=10, top_p=0.98)
                    for i, c in enumerate(self.data)
                ]

            base = Engine(self.model, 1)
            target = base.run(inputs())
            # Wrong suggestions force the slow path without consuming extra RNG.
            draft = NGramDraft(self.model.tokenizer, [s[:2] + "取件，注意保湿。" for s in corpus])
            fast = Engine(self.model, 1, draft=draft)
            actual = fast.run(inputs())
            self.assertEqual(actual, target)
            self.assertGreater(fast.stats.verified_tokens, 0)
            self.assertGreater(fast.stats.rollbacks, 0)
            self.assertLess(fast.calls, base.calls)
