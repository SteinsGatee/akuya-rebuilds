"""Run explicitly with a local OpenCLIP checkpoint and requirements-search.txt."""

import json
import os
import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from clip import inspect, parser, run
from examples.scenes import generate


class VisualSearch(unittest.TestCase):
    def test_text_image_and_reordered_scenes_offline(self):
        samples = Path("examples/scenes.mp4")
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            reverse = root / "different-cut.mp4"
            generate(reverse, (1, 2, 0))
            results = []
            with (
                patch.dict(os.environ, {"HF_HUB_OFFLINE": "1"}),
                patch.object(socket.socket, "connect", side_effect=AssertionError("联网请求")),
            ):
                for n, (name, option, term, video, lo) in enumerate(
                    [
                        ("boat", "--find", "a sailboat on the ocean", samples, 0),
                        ("cactus", "--find", "a green cactus in the desert", samples, 4),
                        ("ball", "--find", "an orange basketball", samples, 8),
                        ("reference", "--reference", "examples/boat.png", samples, 0),
                        ("different-order", "--find", "a green cactus in the desert", reverse, 0),
                    ]
                ):
                    out = root / str(n)
                    args = parser().parse_args(
                        [str(video), "--length", "3", "--count", "1", option, term, "-o", str(out)]
                    )
                    project = run(args)
                    hit = project["clips"][0]
                    self.assertGreaterEqual(hit["start"], lo)
                    self.assertLessEqual(hit["end"], lo + 4)
                    self.assertAlmostEqual(inspect(out / "reel.mp4")["duration"], 3.0, delta=0.06)
                    results.append(
                        {
                            "test": name,
                            "query": term,
                            "start": hit["start"],
                            "end": hit["end"],
                            "similarity": hit["signals"]["clip_similarity"],
                        }
                    )
            print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    unittest.main()
