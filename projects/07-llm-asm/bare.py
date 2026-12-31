"""Start the x86-64 Multiboot or UEFI decoder with one original dense Qwen GGUF."""
import argparse
from dataclasses import dataclass
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile

from qwen import GGUF, Decoder, Tokenizer

BUILD = Path(__file__).resolve().parent / "build"
KERNEL = BUILD / "qwen.mb"
EFI = BUILD / "BOOTX64.EFI"
OVMF = Path(os.environ.get("OVMF_DIR", "/usr/share/OVMF")).resolve()
FIRMWARE = OVMF / "OVMF_CODE_4M.fd"
VARIABLES = OVMF / "OVMF_VARS_4M.fd"


@dataclass
class Output:
    ids: list
    scores: list
    text: bytes
    log: str


def report(data):
    log = data.decode("ascii", errors="replace")
    records = re.findall(r"^TOKEN (\d+) ([0-9a-f]{8})$", log, flags=re.M)
    line = re.search(rb"^TEXT (.*)$", data, flags=re.M)
    if not records or not log.endswith("DONE\n") or line is None:
        raise ValueError("裸机未完成推理\n" + log)
    text = re.sub(rb"\\x([0-9a-f]{2})", lambda m: bytes.fromhex(m[1].decode()), line[1])
    return Output([int(t) for t, _ in records],
                  [struct.unpack(">f", bytes.fromhex(v))[0] for _, v in records], text, log)


def efi_args(root, params, work):
    if not EFI.is_file() or not FIRMWARE.is_file() or not VARIABLES.is_file():
        raise ValueError("需要 sh bare/build-efi.sh，以及 OVMF_DIR 里的 OVMF_CODE_4M.fd 和 OVMF_VARS_4M.fd")
    boot_dir = root / "esp/EFI/BOOT"
    boot_dir.mkdir(parents=True)
    shutil.copyfile(EFI, boot_dir / "BOOTX64.EFI")
    (root / "code.fd").symlink_to(FIRMWARE)
    shutil.copyfile(VARIABLES, root / "vars.fd")
    (root / "args.txt").write_text(params+f" work={work}", encoding="ascii")
    return ["-machine", "q35", "-serial", "file:boot.txt",
            "-drive", "if=pflash,unit=0,format=raw,file=code.fd,readonly=on",
            "-drive", "if=pflash,unit=1,format=raw,file=vars.fd",
            "-drive", "if=virtio,file=fat:esp,format=raw,readonly=on",
            "-fw_cfg", "name=opt/akuya/gguf,file=model.gguf",
            "-fw_cfg", "name=opt/akuya/args,file=args.txt"]


def boot(model, ids, count, uefi=False):
    if not 1 <= count <= 256 or not 1 <= len(ids) <= 1024:
        raise ValueError("需要 1–1024 个输入词元和 1–256 个生成词元")
    context = len(ids)+count-1
    props = model.meta
    prefix = model.arch + "."
    d = props.get(prefix+"attention.key_length",
                  props[prefix+"embedding_length"]//props[prefix+"attention.head_count"])
    cache = 8 * props[prefix+"block_count"] * props[prefix+"attention.head_count_kv"] * d * context
    work = 64 + math.ceil(cache/(1 << 20))
    memory = work + math.ceil(model.path.stat().st_size/(1 << 20))
    if memory > 2048 or not model.path.is_file():
        raise ValueError("需要普通 GGUF 文件，模型、缓存和工作区合计最多 2 GiB")
    qemu = shutil.which("qemu-system-x86_64")
    if not qemu:
        raise ValueError("需要 qemu-system-x86_64")
    if not uefi and not KERNEL.is_file():
        raise ValueError("请先用 sh bare/build.sh 构建 Multiboot 内核")
    # QEMU treats spaces and commas in Multiboot module arguments as separators.
    # Give it a short, temporary link to the original read-only model instead.
    with tempfile.TemporaryDirectory() as directory:
        (Path(directory)/"model.gguf").symlink_to(model.path.resolve(strict=True))
        params = "ids=" + ",".join(map(str, ids)) + f" count={count}"
        ram = memory + (256 if uefi else 0)
        command = [qemu, "-accel", "tcg", "-cpu", "max", "-m", str(ram), "-display", "none",
                   "-no-reboot", "-nodefaults", "-nic", "none", "-debugcon", "stdio",
                   "-device", "isa-debug-exit,iobase=0xf4,iosize=1"]
        if uefi:
            command += efi_args(Path(directory), params, work)
        else:
            command += ["-device", "VGA", "-kernel", str(KERNEL), "-initrd", "model.gguf",
                        "-append", params]
        result = subprocess.run(command, cwd=directory, stdout=subprocess.PIPE,
                                timeout=600 if model.path.stat().st_size > 64<<20 else 45)
    if result.returncode != 33:
        raise RuntimeError(f"QEMU exit {result.returncode}\n" + result.stdout.decode(errors="replace"))
    if uefi and b"ExitBootServices OK" not in result.stdout:
        raise RuntimeError("UEFI 未完成引导交接")
    return report(result.stdout)


def compare(model, ids, n, output, engine=None):
    sequence = list(ids)
    expected, scores = [], []
    with Decoder(model, len(ids)+n-1, 1, engine) as decoder:
        for _ in range(n):
            logits = decoder.logits(sequence)
            best = int(logits.argmax())
            expected.append(best)
            scores.append(float(logits[best]))
            if best == model.meta["tokenizer.ggml.eos_token_id"]:
                break
            sequence.append(best)
    if output.ids != expected:
        raise ValueError(f"裸机词号 {output.ids} 和本机词号 {expected} 不一致")
    if not all(math.isfinite(v) for v in [*scores, *output.scores]):
        raise ValueError("出现非有限分数")
    return max(abs(a-b) for a, b in zip(output.scores, scores))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("prompt")
    parser.add_argument("-n", type=int, default=8)
    parser.add_argument("--chat", action="store_true")
    parser.add_argument("--uefi", action="store_true", help="使用 OVMF 引导 64 位 EFI 应用")
    parser.add_argument("--verify", action="store_true", help="启动完成后另用桌面解码器核对")
    args = parser.parse_args()
    try:
        gguf = GGUF(args.model)
        tokenizer = Tokenizer(gguf.meta)
        ids = tokenizer.prompt(args.prompt, args.chat)
        answer = boot(gguf, ids, args.n, args.uefi)
        print(answer.log, end="")
        print("续写", answer.text.decode("utf-8", errors="replace"))
        if args.verify:
            difference = compare(gguf, ids, args.n, answer)
            print(f"两端 {len(answer.ids)} 个词号一致，最高分最大绝对差 {difference:.6g}")
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
        parser.error(str(exc))
