# 10 · NV Probe 显卡诊断

换了一次驱动，哪张卡掉了，哪条 PCIe 链路变窄了？采集前后两次读数，按 PCI 地址比对。只用 Python 3.10 以上的标准库就能读 Linux 的 sysfs。装有 `nvidia-smi` 时一起采集温度、显存、功耗和利用率。

## 先用两张模拟卡跑一次

```sh
python3 nvprobe.py --read examples/after.json --compare examples/before.json
sh test.sh
```

第一张卡使用了 8 条通道，上一份记录中为 16 条。第二张卡出现在 PCI 列表里，还没绑定驱动。空闲时链路可能降速，先在相同负载下复查。示例是构造的数据，便于在没有 NVIDIA 硬件的机器上复现。

## 在 Linux 上采集

```sh
python3 nvprobe.py --save before.json
# 进行你的驱动或硬件调整，再对照前一次读数
python3 nvprobe.py --compare before.json --save after.json
python3 nvprobe.py --read after.json --json
```

`--save` 保存可重放的原始读数，`--json` 输出合并后的检测结果。按 PCI 地址而非 GPU 序号对齐。换槽会显示旧设备移除、新设备加入。检查的对象是普通物理卡，MIG 和 MPS 逻辑实例没有单独编号。SMI 缺失或返回错误时，报告会指出原因，仍然列出 PCI 读数。

## 可选的 Linux 内核探针

`aknv.c` 是一个独立的只读 PCI 探针。它通过 `/proc/aknv` 提供显示与计算控制器的设备号、修订号、链路代际、通道数和六个 BAR 的大小，每次读取都重新枚举。Python 只挑出 NVIDIA 设备，并与 sysfs 交叉检查。BAR 是 CPU 能访问的设备资源窗口，大小与显存容量可以不同。

在装有对应内核头文件的 Linux 测试机上执行以下命令。先编译，按需加载和卸载。

```sh
make module
sudo insmod ./aknv.ko
cat /proc/aknv
python3 nvprobe.py
sudo rmmod aknv
make clean
```

指定其他内核构建目录时可用 `make module KDIR=/path/to/kernel/build`。Linux Kbuild 要求源码目录的绝对路径没有空格。测试脚本只在传入 `KDIR` 时编译模块，始终由你决定是否加载。

这个版本重写了 [nvdriver](https://github.com/nvdriver/nvdriver) 中适合驱动开发的设备枚举与状态核对环节。探针保留现有驱动，省去解绑、重启和 GPU 寄存器写入。CUDA、显示输出和视频编解码仍由原有驱动负责。

接口参考 [Linux PCI sysfs](https://docs.kernel.org/PCI/sysfs-pci.html) 和 [NVIDIA SMI](https://docs.nvidia.com/deploy/nvidia-smi/index.html)。
