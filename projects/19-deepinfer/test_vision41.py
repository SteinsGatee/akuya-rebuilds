"""Numerics and data plumbing for the V4.1 vision branch. Tests run offline."""

import base64
import json
import math
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageOps
from safetensors.numpy import save_file

from fixture41 import tiny_vision
from flash_weights import Shards
from vision41 import Vision41, _angles, _pool, _rotate, weight_shapes


def picture(width=10, height=8):
    y, x = np.indices((height, width))
    channels = [x * 17 + y * 11, y * 47 + x * 3, x * 7 + y * 53]
    return Image.fromarray(np.stack(channels, axis=-1).astype(np.uint8))


def reference(cfg, params, grid, patches):
    """Slow float64 cross-check: construct rotations as full matrices and visit each cell by index."""
    w = {key: value.astype(np.float64) for key, value in params.items()}
    v = cfg["vision_config"]
    n, d = len(patches), v["hidden_size"]
    heads = v["num_attention_heads"]
    width = d // heads
    x = patches.reshape(n, -1).astype(np.float64)

    def linear(y, name):
        return np.stack([w[name + ".weight"].dot(row) for row in y]) + w.get(name + ".bias", 0)

    def normalized(y, name):
        return np.stack(
            [row * w[name + ".weight"] / math.sqrt(row.dot(row) / d + 1e-6) for row in y]
        )

    rotations = []
    for index in range(n):
        matrix = np.eye(width)
        for axis, position in enumerate(divmod(index, grid.width)):
            for k in range(width // 4):
                angle = position / (v["rope_theta"] ** (4 * k / width))
                p = k + axis * width // 4
                q = p + width // 2
                matrix[p, p] = matrix[q, q] = math.cos(angle)
                matrix[q, p] = math.sin(angle)
                matrix[p, q] = -math.sin(angle)
        rotations.append(matrix)
    x = linear(x, "vision.patch_embed.proj")
    for i in range(v["num_hidden_layers"]):
        name = f"vision.blocks.{i}."
        fused = linear(normalized(x, name + "norm1"), name + "attn.wqkv")
        context = np.zeros_like(x)
        for head in range(heads):
            start = head * width
            span = slice(start, start + width)
            q = np.stack([rotations[j].dot(fused[j, span]) for j in range(n)])
            k = np.stack(
                [rotations[j].dot(fused[j, start + d : start + d + width]) for j in range(n)]
            )
            values = fused[:, start + 2 * d : start + 2 * d + width]
            for j, row in enumerate(q):
                score = np.array([row.dot(other) / math.sqrt(width) for other in k])
                prob = np.exp(score - score.max())
                context[j, span] = sum(p * value for p, value in zip(prob, values)) / sum(prob)
        x += linear(context, name + "attn.wo")
        first, second = np.hsplit(linear(normalized(x, name + "norm2"), name + "mlp.w1"), 2)
        x += linear(first * second / (1 + np.exp(-first)), name + "mlp.w2")
    x = normalized(x, "vision.norm")
    rows, cols = grid.cells
    stride = grid.stride
    output = [w["image_start"]]
    for y in range(rows):
        for x0 in range(cols):
            values = []
            for channel in range(d):
                for j in range(stride):
                    for i in range(stride):
                        a, b = y * stride + j, x0 * stride + i
                        values.append(
                            x[a * grid.width + b, channel]
                            if a < grid.height and b < grid.width
                            else 0
                        )
            hidden = linear([values], "aligner.w1")[0]
            hidden = [s * (1 + math.erf(s / math.sqrt(2))) / 2 for s in hidden]
            output.append(linear([hidden], "aligner.w2")[0])
        output.append(w["image_newline"])
    output.append(w["image_end"])
    return np.array(output)


class VisionChecks(unittest.TestCase):
    def setUp(self):
        self.config, self.weights = tiny_vision()
        self.vision = Vision41(self.config, self.weights)

    def test_published_dimensions_and_token_budget_without_loading_the_checkpoint(self):
        cfg = {
            "image_token_id": 129264,
            "text_config": {"hidden_size": 5120},
            "vision_config": {
                "num_hidden_layers": 32,
                "hidden_size": 1024,
                "num_attention_heads": 16,
                "intermediate_size": 2816,
                "patch_size": 14,
                "rope_theta": 10000,
                "downsample_ratio": 3,
                "max_image_tokens": 1024,
                "min_pixels": 295936,
                "max_wh_ratio": None,
            },
        }
        shapes = weight_shapes(cfg)
        self.assertEqual(len(shapes), 266)
        self.assertEqual(shapes["vision.patch_embed.proj.weight"], (1024, 588))
        self.assertEqual(shapes["vision.blocks.31.mlp.w1.weight"], (5632, 1024))
        self.assertEqual(shapes["aligner.w1.weight"], (5120, 9216))
        model = Vision41(cfg, {})
        for size, resized, cells, count in [
            ((100, 100), (546, 546), (13, 13), 184),
            ((1920, 1080), (1708, 966), (23, 41), 968),
            ((4000, 4000), (1302, 1302), (31, 31), 994),
            ((100000, 1), (42882, 42), (1, 1021), 1024),
            ((1, 100000), (42, 21462), (511, 1), 1024),
        ]:
            grid = model.plan(*size)
            self.assertEqual((grid.size, grid.cells, grid.tokens), (resized, cells, count))
        for width in (1, 17, 42, 543, 1080, 1366, 4032, 6000, 80000):
            for height in (1, 19, 30, 63, 512, 1080, 4096, 16000):
                grid = model.plan(width, height)
                self.assertTrue(4 <= grid.tokens <= 1024)
                self.assertTrue(grid.height > 0 and grid.width > 0)

    def test_rgb_patch_order_gray_padding_alpha_and_inline_input(self):
        img = Image.new("RGBA", (4, 2), (255, 0, 255, 100))
        img.putpixel((0, 1), (0, 255, 0, 255))
        img.putpixel((2, 0), (0, 0, 255, 0))
        grid, patches = self.vision.preprocess(img)
        self.assertEqual((grid.height, grid.width), (1, 2))
        self.assertEqual(patches.shape, (2, 3, 2, 2))
        np.testing.assert_array_equal(patches[0, :, 1, 0], [-1, 1, -1])
        np.testing.assert_array_equal(patches[1, :, 0, 0], [-1, -1, 1])
        np.testing.assert_array_equal(patches.view(np.uint32) & 65535, 0)
        # 7x1 is padded to the next 2-pixel boundary, not stretched vertically.
        padded = self.vision.preprocess(Image.new("RGB", (7, 1), "white"))[1]
        self.assertAlmostEqual(float(padded[0, 0, 1, 0]), -1 / 255, places=4)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "本地图.png"
            img.save(path)
            raw = path.read_bytes()
            encoded = base64.b64encode(raw).decode()
            for source in [
                path,
                str(path),
                raw,
                {"data": raw},
                {"source": {"data": encoded}},
                {"url": "data:image/png;base64," + encoded},
            ]:
                np.testing.assert_array_equal(self.vision.preprocess(source)[1], patches)
        self.config["vision_config"]["max_wh_ratio"] = 2
        limited = Vision41(self.config, self.weights)
        grid, padded = limited.preprocess(Image.new("RGB", (100, 4), "white"))
        self.assertEqual(grid.size, (8, 4))
        np.testing.assert_array_equal(padded, 1)

    def test_axis_rotation_and_partial_channel_major_cells(self):
        grid = self.vision.plan(8, 4)
        turn = _angles(grid.height, grid.width, 8, 10000)
        x = np.zeros((grid.height * grid.width, 1, 8), np.float32)
        x[:, :, :4] = 1
        transformed = _rotate(x, turn)
        np.testing.assert_allclose(transformed[0], x[0])
        self.assertAlmostEqual(float(transformed[1, 0, 6]), math.sin(1), places=6)
        self.assertAlmostEqual(float(transformed[4, 0, 6]), 0, places=6)
        self.assertAlmostEqual(float(transformed[4, 0, 5]), math.sin(0.01), places=6)
        expected = np.array(
            [
                [1, 2, 3, 5, 6, 7, 0, 0, 0, 11, 12, 13, 15, 16, 17, 0, 0, 0],
                [4, 0, 0, 8, 0, 0, 0, 0, 0, 14, 0, 0, 18, 0, 0, 0, 0, 0],
            ]
        )
        data = np.array([[i, i + 10] for i in range(1, 9)], np.float32)
        np.testing.assert_array_equal(_pool(data, grid), expected)

    def test_two_layers_match_independent_float64_matrix_reference_with_query_tiling(self):
        image = picture()
        grid, patches = self.vision.preprocess(image)
        truth = reference(self.config, self.weights, grid, patches)
        observed = self.vision.encode(image)
        self.assertEqual(observed.dtype, np.float32)
        np.testing.assert_allclose(observed, truth, atol=2e-6, rtol=2e-5)
        with patch("vision41._SCORE_LIMIT", 1):
            np.testing.assert_allclose(self.vision.encode(image), truth, atol=2e-6, rtol=2e-5)
        original = self.vision.transform(grid, patches)
        patches[-1] *= -1
        self.assertGreater(
            np.linalg.norm(self.vision.transform(grid, patches)[0] - original[0]), 1e-5
        )

    def test_interleaved_placeholders_newlines_and_context_validation(self):
        a, b = picture(14, 8), picture(4, 6)
        marker = self.vision.image_token_id
        x = self.vision.encode(a)
        y = self.vision.encode(b)
        ids, values = self.vision.expand([1, marker, 7, 8, marker, 2], [a, b])
        self.assertEqual(ids, [1] + [marker] * 10 + [7, 8] + [marker] * 4 + [2])
        self.assertEqual(list(values), [*range(1, 11), *range(13, 17)])
        np.testing.assert_array_equal(np.stack(list(values.values())), np.vstack((x, y)))
        for i, name in [
            (1, "image_start"),
            (5, "image_newline"),
            (9, "image_newline"),
            (10, "image_end"),
            (13, "image_start"),
            (15, "image_newline"),
            (16, "image_end"),
        ]:
            np.testing.assert_array_equal(values[i], self.weights[name])
        self.assertEqual(self.vision.expand([1, 7, 2], []), ([1, 7, 2], {}))
        with self.assertRaises(ValueError):
            self.vision.expand([marker], [])
        self.config["text_config"]["max_position_embeddings"] = 5
        with self.assertRaisesRegex(ValueError, "context"):
            Vision41(self.config, {}).expand([1, marker], [a])

    def test_validation_does_not_request_remote_files_or_use_mismatched_weights(self):
        for example in [
            "https://example.org/image.png",
            {"url": "file:///tmp/input.png"},
            {"source": {"url": "http://localhost/test"}},
            "data:text/plain;base64,QQ==",
        ]:
            with self.assertRaises(ValueError):
                self.vision.preprocess(example)
        with self.assertRaisesRegex(ValueError, "Missing"):
            Vision41(self.config, {}).encode(picture())
        self.weights["vision.blocks.0.attn.wqkv.weight"] = np.zeros((2, 2))
        with self.assertRaisesRegex(ValueError, "shape"):
            self.vision.encode(picture())
        for key, value in [
            ("num_hidden_layers", 0),
            ("num_attention_heads", 3),
            ("max_image_tokens", 3),
        ]:
            cfg = {**self.config, "vision_config": {**self.config["vision_config"], key: value}}
            with self.assertRaises(ValueError):
                Vision41(cfg, {})

    def test_real_safetensors_image_injection_into_flash_prefill(self):
        from safetensors.numpy import load_file

        from fixture41 import create
        from flash41 import Flash41

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            create(root)
            config = json.loads((root / "config.json").read_text())
            config.update({k: v for k, v in self.config.items() if k != "text_config"})
            (root / "config.json").write_text(json.dumps(config))
            original = {
                name: t
                for name, t in load_file(root / "model.safetensors").items()
                if name.startswith("model.")
            }
            markers = {}
            for i in range(config["text_config"]["num_hidden_layers"]):
                tag = f"model.layers.{i}.mlp.gate."
                original[tag + "e_score_correction_bias"] = np.array(
                    [-1000, -1000, 1000, 1000], np.float32
                )
                markers[tag + "bias_vl"] = np.array([1000, 1000, -1000, -1000], np.float32)
            save_file(original, root / "text.safetensors")
            save_file({**self.weights, **markers}, root / "images.safetensors")
            mapping = {k: "text.safetensors" for k in original}
            mapping.update({k: "images.safetensors" for k in set(self.weights) | set(markers)})
            (root / "model.safetensors.index.json").write_text(json.dumps({"weight_map": mapping}))
            # The encoder also runs on a machine with no language shard on disk.
            (root / "text.safetensors").rename(root / "absent")
            standalone = Vision41.from_checkpoint(root)
            np.testing.assert_array_equal(
                standalone.encode(picture()), self.vision.encode(picture())
            )
            with self.assertRaises(ValueError):
                Shards(root)
            (root / "absent").rename(root / "text.safetensors")
            loaded = Shards(root)
            np.testing.assert_array_equal(
                Vision41(config, loaded).encode(picture()), self.vision.encode(picture())
            )
            model = Flash41(root)
            token = self.vision.image_token_id
            state = model.state(16)
            ids = model.bind_images(state, [1, token, 5], [picture()])
            logits = model.block([ids], [state], all_logits=True)
            self.assertTrue(np.isfinite(logits).all())
            self.assertEqual(state.position, len(ids))
            expected = np.tile([len(ids) - 2, len(ids) - 2, 2, 2], (model.layers, 1))
            np.testing.assert_array_equal(model.expert_load, expected)
            with self.assertRaises(ValueError):
                model.bind_images(state, [token], [picture()])
            with self.assertRaises(ValueError):
                model.bind_images(model.state(2), [token], [picture()])
            other = model.state(16)
            changed = model.bind_images(other, [1, token, 5], [Image.new("RGB", (10, 8), "red")])
            second = model.block([changed], [other], all_logits=True)
            self.assertEqual(changed, ids)
            np.testing.assert_array_equal(logits[0, 0], second[0, 0])
            self.assertGreater(np.linalg.norm(logits[0, -1] - second[0, -1]), 1e-5)


def check_layout(config, first, index):
    """Verify a locally supplied config, decoded first-shard header and HF index. No parameter data is read."""
    shapes = weight_shapes(json.loads(Path(config).read_text()))
    entries = json.loads(Path(first).read_text())
    inventory = json.loads(Path(index).read_text())["weight_map"]
    for name, shape in shapes.items():
        if name not in inventory:
            raise ValueError(f"Missing index entry {name}")
        if name not in entries and name in ("image_start", "image_end", "image_newline"):
            continue
        if name not in entries or tuple(entries[name]["shape"]) != shape:
            raise ValueError(f"Missing or incompatible first-shard header entry {name}")
    return {"indexed": len(shapes), "verified_shapes": len(set(entries).intersection(shapes))}


def torch_reference(model, v, img):
    """Independent PyTorch forward pass on the same decoded weights, with bounded layer memory."""
    import torch
    import torch.nn.functional as fn

    g, patches = model.preprocess(img)
    p, r = g.patch, g.stride
    resized = (
        img.resize(g.size, Image.Resampling.BICUBIC)
        if g.stretch
        else ImageOps.pad(img, g.size, method=Image.Resampling.BICUBIC, color=(127, 127, 127))
    )
    pixels = torch.tensor(np.asarray(resized)).permute(2, 0, 1).float()
    raw = ((pixels / 255 - 0.5) * 2).bfloat16().float()
    sequence = fn.unfold(raw.unsqueeze(0), kernel_size=p, stride=p)[0].T
    torch.testing.assert_close(
        sequence, torch.from_numpy(patches.reshape(len(patches), -1)), rtol=0, atol=0
    )

    def param(name):
        return torch.from_numpy(model.weights[name])

    def linear(x, name):
        bias = name + ".bias"
        return fn.linear(x, param(name + ".weight"), param(bias) if bias in model.weights else None)

    def norm(x, name):
        return fn.rms_norm(x, (v["hidden_size"],), param(name + ".weight"), eps=1e-6)

    d = v["hidden_size"]
    heads = v["num_attention_heads"]
    dh = d // heads
    half = dh // 2
    angles = []
    for i in range(g.height * g.width):
        vertical, horizontal = divmod(i, g.width)
        angles.append(
            [
                pos / v["rope_theta"] ** (4 * k / dh)
                for pos in (vertical, horizontal)
                for k in range(dh // 4)
            ]
        )
    angle = torch.tensor(angles, dtype=torch.float32)
    rotations = torch.polar(torch.ones_like(angle), angle).unsqueeze(0)

    def rotated(t):
        z = torch.complex(t[:, :, :half], t[:, :, half:]) * rotations
        return torch.cat((z.real, z.imag), dim=-1)

    x = linear(sequence, "vision.patch_embed.proj")
    for layer in range(v["num_hidden_layers"]):
        key = f"vision.blocks.{layer}."
        y = linear(norm(x, key + "norm1"), key + "attn.wqkv")
        q, k, values = y.view(-1, 3, heads, dh).permute(1, 2, 0, 3)
        attended = fn.scaled_dot_product_attention(rotated(q), rotated(k), values)
        x = x + linear(attended.transpose(0, 1).reshape(-1, d), key + "attn.wo")
        pair = linear(norm(x, key + "norm2"), key + "mlp.w1").reshape(len(x), 2, -1)
        x = x + linear(fn.silu(pair[:, 0]) * pair[:, 1], key + "mlp.w2")
    features = norm(x, "vision.norm").T.reshape(1, d, g.height, g.width)
    cells = fn.unfold(
        fn.pad(features, (0, -g.width % r, 0, -g.height % r)), kernel_size=r, stride=r
    )[0].T
    expected = linear(fn.gelu(linear(cells, "aligner.w1")), "aligner.w2")
    rows, cols = g.cells
    newline = param("image_newline").expand(rows, 1, -1)
    cells_with_breaks = torch.cat((expected.reshape(rows, cols, -1), newline), dim=1)
    result = torch.cat(
        [param("image_start")[None], cells_with_breaks.flatten(0, 1), param("image_end")[None]]
    )
    return result.numpy()


def full_vision(folder, image):
    import torch

    torch.set_num_threads(min(4, torch.get_num_threads()))
    model = Vision41.from_checkpoint(folder)
    v = json.loads((Path(folder) / "config.json").read_text())["vision_config"]
    with Image.open(image) as src:
        img = src.convert("RGB")
    grid = model.plan(*img.size)
    actual = model.encode(img)
    expected = torch_reference(model, v, img)
    delta = np.abs(actual - expected)
    a, b = actual.astype(np.float64), expected.astype(np.float64)
    cosine = np.sum(a * b, axis=1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1))
    report = dict(
        vision_layers=model.depth,
        weight_tensors=len(model.shapes),
        patches=grid.height * grid.width,
        tokens=grid.tokens,
        hidden_size=model.text_width,
        mean_error=float(delta.mean()),
        max_error=float(delta.max()),
        min_cosine=float(cosine.min()),
        relative_l2=float(np.linalg.norm(a - b) / np.linalg.norm(b)),
    )
    print(json.dumps(report, indent=2), flush=True)
    if (
        not np.isfinite(cosine).all()
        or report["relative_l2"] > 0.0005
        or report["min_cosine"] < 0.99999
    ):
        raise AssertionError("Visual features differ from the PyTorch forward pass")


def torch_parity():
    """Optional external numerical oracle using PyTorch's CPU SDPA, RMS norm, unfold and GELU."""
    import torch

    worst = 0
    for size in ((10, 8), (34, 36), (62, 6), (100, 100)):
        cfg, weights = tiny_vision()
        v = cfg["vision_config"]
        if size[0] == 100:
            v.update(patch_size=14, min_pixels=544**2, max_image_tokens=1024)
            weights["vision.patch_embed.proj.weight"] = (
                np.random.default_rng(93).normal(scale=0.03, size=(16, 588)).astype(np.float32)
            )
        model = Vision41(cfg, weights)
        img = picture(*size)
        actual = model.encode(img)
        expected = torch_reference(model, v, img)
        np.testing.assert_allclose(actual, expected, rtol=3e-5, atol=4e-6)
        worst = max(worst, float(np.max(np.abs(actual - expected))))
    return {"torch": torch.__version__, "images": 4, "max_abs_error": worst}


if __name__ == "__main__":
    if sys.argv[1:] == ["--torch"]:
        print(json.dumps(torch_parity()))
    elif len(sys.argv) == 4 and sys.argv[1] == "--checkpoint":
        full_vision(*sys.argv[2:])
    elif len(sys.argv) == 5 and sys.argv[1] == "--layout":
        print(json.dumps(check_layout(*sys.argv[2:])))
    else:
        unittest.main()
