"""Train a tiny DeepSeek-V2 shaped decoder on a synthetic shipping task.

Only needed to regenerate mini/. The actual runtime does not import torch
or Transformers. All names and the route table are invented for this example.
"""

import itertools
import json
from pathlib import Path

import torch
from safetensors.torch import save_file
from tokenizers import Tokenizer, decoders, models, pre_tokenizers
from transformers import DeepseekV2Config, DeepseekV2ForCausalLM

OUT = Path(__file__).parent / "mini"
SITES = {"临海": "东门", "月湾": "南门", "水城": "西门", "花溪": "北门"}
GOODS = {"鲜花": "保湿", "瓷器": "防震", "冰糕": "冷藏", "图书": "防潮"}


def train():
    torch.manual_seed(25)
    torch.set_num_threads(1)
    examples = [
        (f"{city}的{goods}：", f"{gate}取件，注意{note}。")
        for (city, gate), (goods, note) in itertools.product(SITES.items(), GOODS.items())
    ]
    alphabet = sorted(set("".join(x + y for x, y in examples)))
    # The JSON grammar can force punctuation and field names when requested.
    alphabet += list(map(chr, range(32, 127)))
    vocab = {ch: i for i, ch in enumerate(["<unk>", "<bos>", "<eos>"] + alphabet)}
    enc = Tokenizer(models.WordLevel(vocab, unk_token="<unk>"))
    enc.pre_tokenizer = pre_tokenizers.Split("", behavior="isolated")
    enc.decoder = decoders.Fuse()
    enc.add_special_tokens(["<unk>", "<bos>", "<eos>"])
    # Hold four combinations out. The network must combine town and cargo.
    train_set = [(p, a) for i, (p, a) in enumerate(examples) if i % 5]
    seq = torch.tensor([[1] + enc.encode(p + a).ids + [2] for p, a in train_set])
    # The same twelve routes in machine-readable form; the four held-out
    # combinations never occur in either task.
    machine = [
        (
            p + "JSON",
            json.dumps(
                {"gate": a[:2], "care": a[-3:-1]}, ensure_ascii=False, separators=(",", ":")
            ),
        )
        for p, a in train_set
    ]
    structured = torch.tensor([[1] + enc.encode(p + a).ids + [2] for p, a in machine])
    config = DeepseekV2Config(
        vocab_size=len(vocab),
        hidden_size=48,
        intermediate_size=96,
        num_hidden_layers=2,
        num_attention_heads=4,
        num_key_value_heads=4,
        kv_lora_rank=12,
        q_lora_rank=None,
        first_k_dense_replace=1,
        n_routed_experts=4,
        n_shared_experts=1,
        num_experts_per_tok=2,
        qk_nope_head_dim=8,
        qk_rope_head_dim=8,
        v_head_dim=12,
        moe_intermediate_size=24,
        max_position_embeddings=128,
        bos_token_id=1,
        eos_token_id=2,
        tie_word_embeddings=False,
    )
    config._attn_implementation = "eager"
    model = DeepseekV2ForCausalLM(config)
    model.train()
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.006, weight_decay=0.01)

    def objective(batch, offset):
        logits = model(batch[:, :-1], use_cache=False).logits[:, offset:]
        return torch.nn.functional.cross_entropy(
            logits.flatten(0, 1), batch[:, offset + 1 :].flatten()
        )

    for step in range(260):
        loss = objective(seq, len(train_set[0][0])) + objective(structured, len(machine[0][0]))
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimizer.step()
        if step % 30 == 0:
            print(step, round(loss.item(), 6))
    model.eval()
    OUT.mkdir(exist_ok=True)
    # Store a single safe, data-only tensor file and explicit model metadata.
    save_file(
        {k: t.detach().contiguous() for k, t in model.state_dict().items()},
        OUT / "model.safetensors",
    )
    enc.save(str(OUT / "tokenizer.json"))
    config.to_json_file(OUT / "config.json", use_diff=False)
    with torch.no_grad():
        probe = seq[0, :9].unsqueeze(0)
        reference = model(probe, use_cache=False).logits[0].numpy().tolist()
    (OUT / "reference.json").write_text(
        json.dumps({"ids": probe[0].tolist(), "logits": reference}), encoding="utf-8"
    )
    (OUT / "eval.json").write_text(
        json.dumps(
            [
                {"prompt": p, "expected": a, "heldOut": i % 5 == 0}
                for i, (p, a) in enumerate(examples)
            ],
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    train()
