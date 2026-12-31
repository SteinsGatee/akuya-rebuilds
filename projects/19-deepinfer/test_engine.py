import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request as HTTPRequest
from urllib.request import urlopen

import numpy as np

from engine import Engine, Request, collect
from model import MINI, Model
from serve import create_server


class TestCPU(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = Model()
        cls.cases = json.loads((MINI / "eval.json").read_text())

    def test_reference(self):
        sample = json.loads((MINI / "reference.json").read_text())
        state = self.model.state(len(sample["ids"]))
        actual = [self.model.advance([t], [state])[0] for t in sample["ids"]]
        np.testing.assert_allclose(actual, sample["logits"], atol=3e-5, rtol=1e-5)
        with self.assertRaises(ValueError):
            self.model.advance([0], [state])
        self.assertEqual(state.kv.shape[-1], 20)

    def test_train_and_held_out(self):
        engine = Engine(self.model, 5)
        results = engine.run([Request(row["prompt"]) for row in self.cases])
        self.assertEqual(engine.max_active, 5)
        for expected, actual in zip(self.cases, results):
            self.assertEqual(actual["text"], expected["expected"], expected)
            self.assertEqual(actual["finish_reason"], "stop")

    def test_mixed_lengths_and_refill(self):
        prompts = ["花溪的图书：", "冰糕", "临海的鲜花：", "月", "水城的冰糕："]

        def run(batch):
            jobs = [Request(p, 9, temperature=0.65, seed=i) for i, p in enumerate(prompts)]
            return Engine(self.model, batch).run(jobs)

        self.assertEqual(run(1), run(3))
        new = Engine(self.model, 2)
        one = new.submit(Request("月湾的瓷器："))
        for _ in range(4):
            new.tick()
        two = new.submit(Request("花溪的图书："))
        while new.tick():
            pass
        self.assertEqual(collect(one)["text"], "南门取件，注意防震。")
        self.assertEqual(collect(two)["text"], "北门取件，注意防潮。")

    def test_options_cancellation_and_limits(self):
        engine = Engine(self.model)
        bad = engine.submit(Request("花溪的图书："))
        bad.cancelled = True
        r = engine.run([Request("花溪的图书：", options=["南门", "东门"])])[0]
        self.assertIn(r["text"], ["南门", "东门"])
        self.assertTrue(bad.output.empty())
        self.assertEqual(engine.run([Request("x", options=["zzz"])])[0]["text"], "zzz")
        for case in [
            Request(""),
            Request("x", 128),
            Request("x", options=["鲸"]),
            Request("x", temperature=-1),
        ]:
            with self.assertRaises(ValueError):
                engine.submit(case)
        self.assertEqual(engine.run([Request("水城的冰糕：", 2)])[0]["text"], "西门")

    def test_http(self):
        srv = create_server(self.model, 0, 4)
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{srv.server_port}/v1/completions"

        def post(data):
            r = HTTPRequest(url, json.dumps(data).encode(), {"Content-Type": "application/json"})
            with urlopen(r, timeout=10) as response:
                return response.read().decode()

        try:
            with ThreadPoolExecutor(4) as pool:
                replies = list(pool.map(lambda r: post({"prompt": r["prompt"]}), self.cases[:4]))
                for data, row in zip(replies, self.cases):
                    self.assertEqual(json.loads(data)["choices"][0]["text"], row["expected"])
            lines = post({"prompt": "花溪的图书：", "stream": True}).strip().split("\n\n")
            self.assertEqual(lines.pop(), "data: [DONE]")
            self.assertEqual(
                "".join(json.loads(line[6:])["choices"][0]["text"] for line in lines),
                "北门取件，注意防潮。",
            )
            body = {
                "messages": [{"role": "user", "content": "临海的鲜花：JSON"}],
                "response_format": {
                    "type": "json_schema",
                    "json_schema": {
                        "name": "shipment",
                        "schema": json.loads((MINI.parent / "examples/gate.json").read_text())[
                            "schema"
                        ],
                    },
                },
            }
            old = url
            url = url.replace("/v1/completions", "/v1/chat/completions")
            reply = json.loads(post(body))
            msg = reply["choices"][0]["message"]
            self.assertEqual(json.loads(msg["content"]), {"gate": "东门", "care": "保湿"})
            stream = post({**body, "stream": True})
            self.assertIn('"delta"', stream)
            self.assertIn("[DONE]", stream)
            url = old
            with self.assertRaises(HTTPError) as err:
                post({"prompt": "x", "max_tokens": 999})
            self.assertEqual(err.exception.code, 400)
        finally:
            srv.shutdown()
            srv.worker.close()
            srv.server_close()
            thread.join()


if __name__ == "__main__":
    unittest.main()
