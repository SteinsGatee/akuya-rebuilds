"""Local CPU vision path for V4.1-Flash.

The patch sequence and the smaller language grid count different things.
The latter has a learned newline after every row, including the last one.
Only local paths, user-provided bytes, inline image data and PIL objects are read.
"""

import base64
import io
import json
import math
from dataclasses import dataclass
from os import PathLike
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

# Softmax is taken across *all* keys. Tiling only the query axis bounds
# the score buffer to about 16 MiB even for a full-size image.
_SCORE_LIMIT = 4_194_304


@dataclass(frozen=True)
class Grid:
    height: int  # patch rows
    width: int  # patch columns
    patch: int
    stride: int
    stretch: bool

    @property
    def size(self):
        """Pillow uses width first."""
        return self.width * self.patch, self.height * self.patch

    @property
    def cells(self):
        """Language grid (rows, columns), excluding delimiter positions."""
        return tuple((n + self.stride - 1) // self.stride for n in (self.height, self.width))

    @property
    def tokens(self):
        rows, cols = self.cells
        return rows * (cols + 1) + 2


def weight_shapes(config):
    """Raw names in the public safetensors index. This function reads no weights."""
    v = config["vision_config"]
    d, h = v["hidden_size"], config["text_config"]["hidden_size"]
    middle = v["intermediate_size"]
    shapes = {
        "vision.patch_embed.proj.weight": (d, 3 * v["patch_size"] ** 2),
        "vision.patch_embed.proj.bias": (d,),
        "vision.norm.weight": (d,),
        "aligner.w1.weight": (h, d * v["downsample_ratio"] ** 2),
        "aligner.w1.bias": (h,),
        "aligner.w2.weight": (h, h),
        "aligner.w2.bias": (h,),
        "image_start": (h,),
        "image_newline": (h,),
        "image_end": (h,),
    }
    for i in range(v["num_hidden_layers"]):
        prefix = f"vision.blocks.{i}."
        for suffix, shape in {
            "norm1.weight": (d,),
            "norm2.weight": (d,),
            "attn.wqkv.weight": (3 * d, d),
            "attn.wqkv.bias": (3 * d,),
            "attn.wo.weight": (d, d),
            "attn.wo.bias": (d,),
            "mlp.w1.weight": (2 * middle, d),
            "mlp.w2.weight": (d, middle),
        }.items():
            shapes[prefix + suffix] = shape
    return shapes


def _read(image):
    if isinstance(image, Image.Image):
        return image.convert("RGB")
    if isinstance(image, dict):
        # A structured record can contain bytes or inline data, never an
        # instruction to fetch an arbitrary URL / local file on a server.
        source = image.get("source", image)
        if not isinstance(source, dict):
            raise ValueError("Image source must be an object containing inline data")
        if "data" in source:
            image = source["data"]
            if isinstance(image, str):
                image = base64.b64decode(image, validate=True)
        else:
            image = source.get("url", "")
            if not isinstance(image, str) or not image.startswith("data:image/"):
                raise ValueError("Only embedded images are allowed in a message")
    if isinstance(image, str) and image.startswith("data:"):
        kind, _, data = image.partition(",")
        if not kind.startswith("data:image/") or not kind.endswith(";base64"):
            raise ValueError("Expected a base64 image data URI")
        image = base64.b64decode(data, validate=True)
    if isinstance(image, (bytes, bytearray, memoryview)):
        image = io.BytesIO(image)
    elif not isinstance(image, (str, PathLike)) or "://" in str(image):
        raise ValueError("Expected local image data or a local path")
    with Image.open(image) as source:
        return source.convert("RGB")


def _round_bf16(x):
    # Round-to-nearest with ties to even. These finite pixel intensities
    # are subsequently carried in float32 on CPUs without a bfloat16 dtype.
    bits = x.view(np.uint32)
    up = np.uint32(0x7FFF) + ((bits >> 16) & 1)
    return ((bits + up) & np.uint32(0xFFFF0000)).view(np.float32)


def _angles(rows, cols, head_dim, theta):
    # Each half of a head contains first the vertical and then the
    # horizontal frequencies. Rotation pairs the halves, not adjacent lanes.
    quarter = head_dim // 4
    inv = np.power(np.float32(theta), -np.arange(quarter, dtype=np.float32) / quarter)
    coords = np.indices((rows, cols), dtype=np.float32).reshape(2, -1).T
    angles = (coords[:, :, None] * inv).reshape(rows * cols, 1, 2 * quarter)
    return np.cos(angles), np.sin(angles)


def _rotate(tensor, rotation):
    real, imaginary = np.split(tensor, 2, axis=-1)
    cosine, sine = rotation
    return np.concatenate(
        (real * cosine - imaginary * sine, imaginary * cosine + real * sine), axis=-1
    )


def _attention(q, k, v):
    length, heads, dim = q.shape
    result = np.empty_like(q)
    step = max(1, _SCORE_LIMIT // (length * heads))
    keys, values = k.transpose(1, 2, 0), v.transpose(1, 0, 2)
    for start in range(0, length, step):
        span = slice(start, start + step)
        scores = q[span].transpose(1, 0, 2) @ keys
        scores *= np.float32(1 / math.sqrt(dim))
        scores -= scores.max(axis=-1, keepdims=True)
        np.exp(scores, out=scores)
        scores /= scores.sum(axis=-1, keepdims=True)
        result[span] = (scores @ values).transpose(1, 0, 2)
    return result.reshape(length, heads * dim)


def _gelu(x):
    # Use the Gaussian CDF, including its tails, without requiring SciPy.
    z = x.ravel() * np.float32(1 / math.sqrt(2))
    erf = np.fromiter(map(math.erf, z), dtype=np.float32, count=z.size)
    return (x * 0.5) * (1 + erf.reshape(x.shape))


def _pool(features, grid):
    """Zero-fill partial cells at the lower/right edges. Pack channel, row, column."""
    rows, cols = grid.cells
    r, channels = grid.stride, features.shape[-1]
    picture = np.zeros((rows * r, cols * r, channels), dtype=np.float32)
    picture[: grid.height, : grid.width] = features.reshape(grid.height, grid.width, channels)
    cells = picture.reshape(rows, r, cols, r, channels)
    return cells.transpose(0, 2, 4, 1, 3).reshape(rows * cols, channels * r * r)


class Vision41:
    @classmethod
    def from_checkpoint(cls, directory):
        """Only the vision, aligner and image boundary tensors need to be on disk."""
        from flash_weights import Shards

        config = json.loads((Path(directory) / "config.json").read_text())
        return cls(config, Shards(directory, required=weight_shapes(config)))

    def __init__(self, config, weights):
        vision = config.get("vision_config")
        if not vision or vision.get("num_hidden_layers", 0) < 1:
            raise ValueError("This checkpoint does not provide a V4.1 vision encoder")
        self.image_token_id = config["image_token_id"]
        self.max_context = config["text_config"].get("max_position_embeddings")
        self.text_width = config["text_config"]["hidden_size"]
        self.depth = vision["num_hidden_layers"]
        self.width = vision["hidden_size"]
        self.heads = vision["num_attention_heads"]
        self.patch = vision["patch_size"]
        self.stride = vision["downsample_ratio"]
        self.max_tokens = vision["max_image_tokens"]
        self.min_pixels = vision["min_pixels"]
        self.max_aspect = vision.get("max_wh_ratio")
        self.theta = vision["rope_theta"]
        dimensions = (
            self.depth,
            self.text_width,
            self.width,
            self.heads,
            self.patch,
            self.stride,
            self.max_tokens,
            vision["intermediate_size"],
        )
        if not all(type(n) is int and n > 0 for n in dimensions) or self.width % (4 * self.heads):
            raise ValueError("Invalid ViT dimensions. Each head needs a multiple of four channels")
        if (
            self.max_tokens < 4
            or self.min_pixels < 0
            or not math.isfinite(self.theta)
            or self.theta <= 0
        ):
            raise ValueError("Invalid image token, pixel or rotary configuration")
        if self.max_aspect is not None and (
            self.max_aspect < 1 or not math.isfinite(self.max_aspect)
        ):
            raise ValueError("Invalid image aspect ratio")
        self.weights = weights
        self.shapes = weight_shapes(config)

    def plan(self, width, height):
        """Plan the patch grid before opening any weight shard."""
        if width <= 0 or height <= 0:
            raise ValueError("Image dimensions must be positive")
        stretch = self.max_aspect is not None and width >= self.max_aspect * height
        if stretch:
            width = self.max_aspect * height
        area = width * height
        if area < self.min_pixels:
            scale = math.sqrt(self.min_pixels / area)
            width, height = int(width * scale), int(height * scale)
        p, r = self.patch, self.stride
        initial = Grid(math.ceil(height / p), math.ceil(width / p), p, r, stretch)
        if initial.tokens <= self.max_tokens:
            return initial

        # Budget B = rows * (columns + 1). The extra column is the newline.
        # Solve for the continuous grid with this aspect, then round down.
        budget = self.max_tokens - 2
        aspect = height / width
        cols = math.sqrt(0.25 + budget / aspect) - 0.5
        rows = aspect * cols
        if cols < 1:
            h, w = (budget // 2) * r, r
        elif rows < 1:
            h, w = r, (budget - 1) * r
        else:
            cell = r * p
            shrink = min(int(rows) * cell / height, int(cols) * cell / width)
            h, w = max(1, int(height * shrink / p)), max(1, int(width * shrink / p))
        grid = Grid(h, w, p, r, stretch)
        if grid.tokens > self.max_tokens:
            raise ValueError("No representable patch grid fits this image budget")
        return grid

    def preprocess(self, image):
        rgb = _read(image)
        grid = self.plan(*rgb.size)
        if grid.stretch:
            resized = rgb.resize(grid.size, Image.Resampling.BICUBIC)
        else:
            resized = ImageOps.pad(
                rgb, grid.size, method=Image.Resampling.BICUBIC, color=(127, 127, 127)
            )
        pixels = (np.asarray(resized, dtype=np.float32) / 255 - 0.5) * 2
        p = grid.patch
        tiles = pixels.reshape(grid.height, p, grid.width, p, 3).transpose(0, 2, 4, 1, 3)
        patches = tiles.reshape(grid.height * grid.width, 3, p, p)
        return grid, _round_bf16(patches)

    def _weight(self, key):
        try:
            w = np.asarray(self.weights[key], dtype=np.float32)
        except KeyError as exc:
            raise ValueError(f"Missing vision tensor {key}") from exc
        if w.shape != self.shapes[key]:
            raise ValueError(f"Expected {key} shape {self.shapes[key]}, found {w.shape}")
        return w

    def _project(self, x, name):
        return x @ self._weight(name + ".weight").T + self._weight(name + ".bias")

    def _norm(self, x, name):
        scale = self._weight(name + ".weight")
        return (x / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + np.float32(1e-6))) * scale

    def transform(self, grid, patches):
        """Return one contextual feature per input patch, in row-major order."""
        count = grid.height * grid.width
        if patches.shape != (count, 3, self.patch, self.patch) or grid.stride != self.stride:
            raise ValueError("Unexpected image patch layout")
        dim = self.width // self.heads
        position = _angles(grid.height, grid.width, dim, self.theta)
        x = self._project(patches.reshape(count, -1), "vision.patch_embed.proj")
        for index in range(self.depth):
            base = f"vision.blocks.{index}"
            z = self._norm(x, base + ".norm1")
            qkv = self._project(z, base + ".attn.wqkv").reshape(count, 3, self.heads, dim)
            q, k = (_rotate(qkv[:, i], position) for i in (0, 1))
            context = _attention(q, k, qkv[:, 2])
            x += self._project(context, base + ".attn.wo")
            del qkv, q, k, context, z
            up = self._weight(base + ".mlp.w1.weight")
            down = self._weight(base + ".mlp.w2.weight")
            # The MLP is pointwise. Evaluate strips without materializing
            # the entire high-dimensional gate and linear activation.
            for start in range(0, count, 256):
                block = x[start : start + 256]
                norm = self._norm(block, base + ".norm2")
                gate, values = np.split(norm @ up.T, 2, axis=-1)
                activation = gate * np.exp(-np.logaddexp(0, -gate))
                block += (activation * values) @ down.T
        return self._norm(x, "vision.norm")

    def align(self, grid, features):
        merged = _pool(features, grid)
        hidden = _gelu(self._project(merged, "aligner.w1"))
        return self._project(hidden, "aligner.w2")

    def _span(self, grid, patches):
        embeddings = self.align(grid, self.transform(grid, patches))
        span = np.empty((grid.tokens, self.text_width), dtype=np.float32)
        span[0] = self._weight("image_start")
        span[-1] = self._weight("image_end")
        rows, cols = grid.cells
        lines = span[1:-1].reshape(rows, cols + 1, self.text_width)
        lines[:, :cols] = embeddings.reshape(rows, cols, self.text_width)
        lines[:, cols] = self._weight("image_newline")
        return span

    def encode(self, image):
        """Full float32 span including start, one newline per grid row, and end."""
        return self._span(*self.preprocess(image))

    def expand(self, token_ids, images):
        """Replace each single image ID with its full span, keyed by absolute prompt position."""
        tokens = list(token_ids)
        inputs = list(images)
        if tokens.count(self.image_token_id) != len(inputs):
            raise ValueError("Expected exactly one image per image placeholder")
        result, positions = [], {}
        estimated = len(tokens)
        pictures = iter(inputs)
        for token in tokens:
            if token != self.image_token_id:
                result.append(int(token))
                continue
            grid, patches = self.preprocess(next(pictures))
            estimated += grid.tokens - 1
            if self.max_context is not None and estimated > self.max_context:
                raise ValueError("Expanded image prompt exceeds the model context")
            start = len(result)
            span = self._span(grid, patches)
            result.extend([self.image_token_id] * grid.tokens)
            positions.update(enumerate(span, start=start))
        return result, positions


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(
        description="Encode a local image as V4.1 language vectors, including row delimiters"
    )
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("image", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    model = Vision41.from_checkpoint(args.checkpoint)
    features = model.encode(args.image)
    if not np.isfinite(features).all():
        raise ValueError("Nonfinite image vectors")
    with args.output.open("xb") as out:
        np.save(out, features, allow_pickle=False)
    print(
        json.dumps(
            {
                "image_tokens": features.shape[0],
                "width": features.shape[1],
                "dtype": str(features.dtype),
            }
        )
    )
