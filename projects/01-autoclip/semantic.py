"""Offline text-to-frame and image-to-frame search using a local OpenCLIP checkpoint."""

import math
import os
from functools import lru_cache
from pathlib import Path

MODEL = "laion/CLIP-ViT-B-32-laion2B-s34B-b79K"


def checkpoint():
    """Resolve a local file only. This never requests Hub assets or changes its cache."""
    explicit = os.getenv("HIGHLIGHT_CLIP")
    if explicit:
        path = Path(explicit).expanduser()
    else:
        cache = Path(os.getenv("HF_HOME", "~/.cache/huggingface")).expanduser()
        root = Path(os.getenv("HF_HUB_CACHE", cache / "hub")) / ("models--" + MODEL.replace("/", "--"))
        ref = root / "refs/main"
        if not ref.is_file():
            raise ValueError("请将 HIGHLIGHT_CLIP 指向本机的 OpenCLIP ViT-B-32 safetensors 权重。")
        path = root / "snapshots" / ref.read_text().strip() / "open_clip_model.safetensors"
    if path.suffix != ".safetensors" or not path.is_file():
        raise ValueError("视觉检索需要本地 open_clip_model.safetensors 文件。")
    return path


@lru_cache(maxsize=1)
def network(weights):
    try:
        import open_clip
        import torch
    except ImportError as exc:
        raise ValueError("视觉检索需要安装 requirements-search.txt 中的可选依赖。") from exc
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    model, _, transform = open_clip.create_model_and_transforms(
        "ViT-B-32",
        pretrained=str(weights),
        device="cpu",
        precision="fp32",
    )
    return torch, model.eval(), transform, open_clip.get_tokenizer("ViT-B-32")


def match(video, start, end, query=None, reference=None):
    """Score samples by cosine similarity. A result represents comparison within one source."""
    from PIL import Image, ImageOps

    from highlights import raw_chunks

    if bool(query) == bool(reference):
        raise ValueError("请选择一种检索方式，文字或参考图。")
    torch, model, transform, tokenize = network(checkpoint())
    count = math.ceil(2 * (end - start))
    stride = max(1, math.ceil(count / 1200))
    filters = f"fps=2/{stride},scale=224:224:force_original_aspect_ratio=decrease:flags=bicubic,"
    filters += "pad=224:224:(ow-iw)/2:(oh-ih)/2:color=0x767676"
    pipe = raw_chunks(
        video,
        ["-map", "0:v:0", "-vf", filters, "-pix_fmt", "rgb24", "-f", "rawvideo"],
        224 * 224 * 3,
        (start, end),
    )
    scores = []
    batch = []
    with torch.inference_mode():
        if reference:
            with Image.open(reference) as original:
                image = ImageOps.pad(
                    ImageOps.exif_transpose(original).convert("RGB"), (224, 224), color="#767676"
                )
            target = model.encode_image(transform(image).unsqueeze(0), normalize=True)
        else:
            if not query.strip():
                raise ValueError("请输入画面描述。")
            target = model.encode_text(tokenize([query.strip()]), normalize=True)

        def consume():
            embeddings = model.encode_image(torch.stack(batch), normalize=True)
            scores.extend((embeddings @ target.T).flatten().tolist())
            batch.clear()

        for raw in pipe:
            batch.append(transform(Image.frombytes("RGB", (224, 224), raw)))
            if len(batch) == 12:
                consume()
        if batch:
            consume()
    if not scores:
        raise ValueError("选区内没有可用于视觉检索的画面。")
    return [scores[min(len(scores) - 1, i // stride)] for i in range(count)], stride / 2


def normalize(scores):
    """Scale within this video. Nearly identical frames shouldn't yield a strong ranking."""
    lowest, highest = min(scores), max(scores)
    span = max(0.018, highest - lowest)
    return [max(0.0, (s - lowest) / span) for s in scores]
