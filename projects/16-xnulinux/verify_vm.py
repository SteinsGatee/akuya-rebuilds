"""Boot an isolated Linux test guest to exercise the Darwin and GPU modules.

Run on x86-64 Linux after building all three .ko files for the kernel supplied
on the command line. No guest network, writable disk, or host file sharing.
"""
import argparse
import gzip
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
NV = HERE.parent / "10-nvdriver"

INIT = b"""#!/bin/busybox sh
set -eu
bb=/bin/busybox
$bb mount -t devtmpfs devtmpfs /dev
$bb mount -t proc proc /proc
$bb mount -t sysfs sysfs /sys
trap '$bb poweroff -f' EXIT
echo '== isolated kernel =='
$bb uname -rm
$bb insmod /aknv.ko
$bb cat /proc/aknv
$bb rmmod aknv
$bb insmod /akgpu.ko
/check --module
/workload --module
$bb rmmod akgpu
$bb insmod /akdarwin.ko
/client --device selftest
/client --device demo arm64-message
$bb rmmod akdarwin
echo 'All isolated module checks passed'
"""


def write_initramfs(path, files):
    with gzip.open(path, "wb") as stream:
        def record(name, mode, data=b"", major=0, minor=0):
            nonlocal inode
            inode += 1
            name = name.encode() + b"\0"
            fields = (inode, mode, 0, 0, 1, 0, len(data), 0, 0, major, minor, len(name), 0)
            header = b"070701" + "".join(f"{x:08x}" for x in fields).encode() + name
            stream.write(header + bytes(-len(header) % 4))
            stream.write(data)
            stream.write(bytes(-len(data) % 4))

        inode = 0
        for directory in ("dev", "proc", "sys", "bin", "examples"):
            record(directory, stat.S_IFDIR | 0o755)
        record("dev/console", stat.S_IFCHR | 0o600, major=5, minor=1)
        record("init", stat.S_IFREG | 0o755, INIT)
        for name, source in files.items():
            record(name, stat.S_IFREG | 0o755, source.read_bytes())
        record("TRAILER!!!", 0)


def test(kernel):
    with tempfile.TemporaryDirectory() as path:
        tmp = Path(path)
        programs = {
            "client": [HERE / "client.c", HERE / "darwin.c"],
            "workload": [NV / "compute" / name for name in ("workload.c", "akcuda.c", "ptx.c")],
            "check": [NV / "compute" / name for name in ("check.c", "akcuda.c", "ptx.c")],
        }
        for name, files in programs.items():
            subprocess.run(["cc", "-std=c11", "-O2", "-static", *files, "-lm", "-o", tmp / name], check=True)
        busybox = shutil.which("busybox")
        if not busybox:
            raise SystemExit("Install busybox-static before running the guest")
        files = {
            "bin/busybox": Path(busybox),
            **{name: tmp / name for name in programs},
            "aknv.ko": NV / "aknv.ko", "akgpu.ko": NV / "akgpu.ko", "akdarwin.ko": HERE / "akdarwin.ko",
            **{f"examples/{name}.ptx": NV / "examples" / f"{name}.ptx" for name in ("saxpy", "matrix")},
        }
        write_initramfs(tmp / "ram.gz", files)
        cmd = ["qemu-system-x86_64", "-accel", "tcg", "-cpu", "max", "-m", "640",
               "-no-reboot", "-nodefaults", "-nic", "none", "-display", "none",
               "-device", "VGA", "-serial", "stdio", "-kernel", kernel,
               "-initrd", tmp / "ram.gz", "-append", "console=ttyS0 rdinit=/init panic=1 loglevel=3"]
        run = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120)
        print(run.stdout.decode(errors="replace"))
        if run.returncode != 0 or b"All isolated module checks passed" not in run.stdout:
            raise SystemExit("The guest did not pass all module checks")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kernel", type=Path, help="Readable vmlinuz matching the module build headers")
    test(parser.parse_args().kernel)
