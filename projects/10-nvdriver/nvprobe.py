"""Join GPU metadata from Linux PCI, aknv and nvidia-smi by bus address."""
import argparse
import csv
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

QUERY = "pci.bus_id,name,driver_version,memory.used,memory.total,temperature.gpu,utilization.gpu,power.draw"


def bdf(text):
    address = text.lower()
    if not re.fullmatch(r"(?:0000)?[0-9a-f]{4}:[0-9a-f]{2}:[01][0-9a-f]\.[0-7]", address):
        raise ValueError(f"无效的 PCI 地址 {text!r}")
    return address[-12:]


def read(path):
    try:
        return path.read_text(encoding="ascii").strip()
    except FileNotFoundError:
        return None


def enumerate_pci(root):
    cards = {}
    for dev in sorted((root / "sys/bus/pci/devices").iterdir()):
        if read(dev / "vendor") != "0x10de":
            continue
        cls = int(read(dev / "class"), 16)
        if cls >> 16 not in (3, 0x12):
            continue  # e.g. the HDMI audio function on the same board
        driver = dev / "driver"
        resource = read(dev / "resource")
        bars = []
        if resource:
            for line in resource.splitlines()[:6]:
                start, end, _flags = (int(s, 16) for s in line.split())
                bars.append(end - start + 1 if start or end else 0)
        cards[bdf(dev.name)] = {
            "device": read(dev / "device")[2:],
            "driver": driver.readlink().name if driver.is_symlink() else None,
            "class": f"{cls:06x}",
            "bars": bars,
            "width": read(dev / "current_link_width"),
            "max_width": read(dev / "max_link_width"),
            "speed": read(dev / "current_link_speed"),
        }
    return cards


def parse_probe(text):
    rows = {}
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        address, vendor, device, cls, revision, gen, lanes, *bars = line.split()
        if len(bars) != 6:
            raise ValueError("aknv 的 BAR 字段应为 6 个")
        if vendor == "10de":
            rows[bdf(address)] = dict(device=device, revision=revision,
                                      generation=int(gen), lanes=int(lanes),
                                      bars=[int(n) for n in bars])
    return rows


def parse_smi(text):
    def metric(value):
        if value in ("N/A", "[N/A]", "[Not Supported]", "[Unknown Error]"):
            return None
        return float(value)

    rows = {}
    for values in csv.reader(text.splitlines(), skipinitialspace=True):
        if not values:
            continue
        address, name, version, *measurements = (s.strip() for s in values)
        used, total, temperature, utilization, power = map(metric, measurements)
        rows[bdf(address)] = dict(name=name, version=version, used_mib=used, total_mib=total,
                                  temperature_c=temperature, utilization=utilization, watts=power)
    return rows


def collect(root=Path("/")):
    pci = enumerate_pci(root)
    snapshot = dict(pci=pci, kernel=read(root / "sys/module/nvidia/version"),
                    probe=read(root / "proc/aknv"), smi=None, smi_error=None)
    if pci:
        smi = shutil.which("nvidia-smi")
        if not smi:
            snapshot["smi_error"] = "找不到 nvidia-smi，未读取运行指标"
        else:
            try:
                run = subprocess.run([smi, f"--query-gpu={QUERY}", "--format=csv,noheader,nounits"],
                                     capture_output=True, text=True, timeout=10)
            except subprocess.TimeoutExpired:
                snapshot["smi_error"] = "nvidia-smi 超过 10 秒未返回"
            else:
                if run.returncode:
                    snapshot["smi_error"] = (run.stderr or run.stdout).strip() or f"退出码 {run.returncode}"
                else:
                    snapshot["smi"] = run.stdout
    return snapshot


def diagnose(snapshot):
    pci = snapshot["pci"]
    probe = parse_probe(snapshot["probe"] or "")
    smi = parse_smi(snapshot["smi"] or "")
    issues = []
    devices = {}
    if not pci:
        issues.append("Linux PCI 列表中没有 NVIDIA 显示或计算控制器")
    if snapshot["smi_error"]:
        issues.append(snapshot["smi_error"])
    for bus in sorted(set(pci) | set(probe) | set(smi)):
        card, kernel, metrics = pci.get(bus), probe.get(bus), smi.get(bus)
        devices[bus] = device = dict(pci=card, probe=kernel, metrics=metrics, findings=[])
        findings = device["findings"]
        if card is None:
            findings.append("sysfs 中没有这个地址，检查设备是否已移除或受容器隔离")
            continue
        if card["driver"] is None:
            findings.append("PCI 设备尚未绑定驱动，先检查内核模块是否加载")
        elif card["driver"] not in ("nvidia", "nvidia_rs"):
            findings.append(f"设备由 {card['driver']} 接管，请先核对目标驱动")
        if snapshot["probe"] is not None:
            if not kernel:
                findings.append("aknv 未枚举此设备，请重新采集以排查热插拔")
            elif kernel["device"] != card["device"] or (card["bars"] and kernel["bars"] != card["bars"]):
                findings.append("aknv 与 sysfs 的设备号或 BAR 大小不一致")
        if snapshot["smi"] is not None and not metrics:
            findings.append("nvidia-smi 未列出该设备，检查驱动初始化日志")
        if metrics and snapshot["kernel"] and metrics["version"] != snapshot["kernel"]:
            findings.append(f"加载的模块 {snapshot['kernel']} 与 SMI 报告 {metrics['version']} 版本不同")
        if card["width"] and card["max_width"] and card["width"].isdigit() and card["max_width"].isdigit():
            if int(card["width"]) < int(card["max_width"]):
                findings.append(f"链路宽度 x{card['width']}，设备上限 x{card['max_width']}，可在负载下复查")
    return dict(kernel=snapshot["kernel"], findings=issues, devices=devices)


def diff(before, after):
    changes = []
    for address in sorted(set(before["devices"]) | set(after["devices"])):
        old, new = before["devices"].get(address), after["devices"].get(address)
        if not old or not new:
            changes.append(f"{address} {'新增' if new else '移除'}")
            continue
        for group, keys in (("pci", ("device", "driver", "width", "speed", "bars")),
                            ("metrics", ("version", "used_mib", "temperature_c", "utilization", "watts"))):
            for key in keys:
                a, b = ((row[group] or {}).get(key) for row in (old, new))
                if a != b:
                    changes.append(f"{address} {key}  {a} → {b}")
    if before["kernel"] != after["kernel"]:
        changes.append(f"内核模块  {before['kernel']} → {after['kernel']}")
    return changes


def pretty(report):
    def value(v):
        return "—" if v is None else f"{v:g}"

    def capacity(n):
        for unit in ("B", "KiB", "MiB", "GiB"):
            if n < 1024 or unit == "GiB":
                return f"{n:g} {unit}"
            n /= 1024

    print("NVIDIA 模块", report["kernel"] or "未读到版本")
    for problem in report["findings"]:
        print("  ·", problem)
    for address, device in report["devices"].items():
        card, probe, metrics = device["pci"], device["probe"], device["metrics"]
        print(address, metrics["name"] if metrics else "NVIDIA")
        if card:
            bars = ", ".join(f"BAR{i} {capacity(n)}" for i, n in enumerate(card["bars"]) if n)
            print("  10de:" + card["device"], card["driver"] or "未绑定", bars)
            print("  PCIe", card["speed"] or "—", "x" + (card["width"] or "—"))
        if probe:
            print("  aknv  revision", probe["revision"], "generation", probe["generation"] or "—",
                  "lanes", probe["lanes"] or "—")
        if metrics:
            print(f"  显存 {value(metrics['used_mib'])}/{value(metrics['total_mib'])} MiB"
                  f"   GPU {value(metrics['utilization'])}%   {value(metrics['temperature_c'])} °C"
                  f"   {value(metrics['watts'])} W")
        for problem in device["findings"]:
            print("  ·", problem)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--read", type=Path, help="重放一份采集结果")
    parser.add_argument("--save", type=Path, help="保存原始读数为 JSON")
    parser.add_argument("--compare", type=Path, help="比较此前的采集结果")
    parser.add_argument("--json", action="store_true", help="输出带诊断的 JSON")
    args = parser.parse_args()
    if not args.read and sys.platform != "linux":
        parser.error("实时采集需要 Linux，在其他系统可运行 --read examples/after.json")
    try:
        data = json.loads(args.read.read_text(encoding="utf-8")) if args.read else collect()
        report = diagnose(data)
        if args.compare:
            old = diagnose(json.loads(args.compare.read_text(encoding="utf-8")))
            report["changes"] = diff(old, report)
        if args.save:
            args.save.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        if args.json:
            print(json.dumps(report, indent=2, ensure_ascii=False))
        else:
            pretty(report)
            if args.compare:
                print("采集对比")
                print("\n".join(report["changes"]) or "选定的指标均未改变")
    except (KeyError, TypeError, ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
