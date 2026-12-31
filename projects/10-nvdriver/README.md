# 10 · NV Probe 驱动与计算实验

同一份 C 程序可以通过三个后端运行 PTX。没有显卡也能检查参数传递、显存分配、队列、执行和同步，再在有 NVIDIA 硬件的 Linux 测试机上比较结果。

## 跑两段 PTX

需要 C11 编译器、Make 和 Python 3.10 以上。Linux 或 macOS 均可运行。

```sh
sh test.sh
./build/workload
```

[workload.c](compute/workload.c) 调用 CUDA Driver API 子集，先申请四块缓冲区，上传输入，通过模块名取函数，提交网格，等待流同步，再经过设备内复制和回读，逐项核对结果。

| 程序 | 启动方式 | 期望结果 |
| --- | --- | --- |
| [SAXPY](examples/saxpy.ptx) | 8 个块，每块 128 个线程，最后一块用谓词跳过尾部 | 1,003 个元素均为 2.5x + y |
| [矩阵乘法](examples/matrix.ptx) | 二维 2×2 个块，每块 8×8 个线程，循环并执行浮点融合乘加 | 13×13 的 169 个输出均与宿主计算一致 |

可选的 NVIDIA `ptxas` 在 PATH 里或当前环境已安装 `nvidia-cuda-nvcc-cu12` 时，测试还会将同一份 PTX 汇编为 `sm_80` 机器码。编译和实际 GPU 执行是两项独立检查。

### 软件驱动

`make all` 生成名为 `libakcuda` 的共享库，程序通过 [akcuda.h](compute/akcuda.h) 接入。它按顺序执行 PTX 指令，支持线程和块坐标、分支、整数算术、全局内存、FP32 加法、乘法和融合乘加。每个 PTX 文本包含一个入口，最多 16 个参数、256 条指令。同步时才执行已提交网格，所有流共用一个有序队列。未支持的指令直接返回错误。

### Linux 设备队列

在安装内核头文件的 Linux 测试虚拟机中运行下列命令。也可按 [第 16 项](../16-xnulinux) 的步骤在一次性 QEMU 客户机中自动核对，不用向宿主内核插入模块。

```sh
make all module
sudo insmod ./akgpu.ko
sudo ./build/check --module
sudo ./build/workload --module
sudo rmmod akgpu
```

[akgpu.c](akgpu.c) 为每次打开的 `/dev/akgpu` 创建一套独立的虚拟缓冲区，容量 32 MiB，64 个槽位。设备地址的高半部是分配编号，低半部是字节偏移。内核检查边界、对齐和句柄，通过 [queue.h](queue.h) 里的 ioctl 处理申请、释放、主机复制、填充、设备内复制、整数向量加法与乘加。64 项环形队列用已提交和已完成序号表示进度。PTX 解析和浮点运算在用户态完成，设备负责存储和传输，内核没有执行任意 PTX。

### 真实 CUDA 驱动

在已安装可用 NVIDIA 驱动、支持 PTX 7.0 的 Linux 机器执行 `make gpu-test`。这个目标把同一个工作负载直接链接到系统 `libcuda.so.1`，使用设备 0。硬件或驱动不可用时命令会失败，软件库不会冒充实机结果。

## 诊断显卡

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

## 原版功能对照

[上游 nvdriver](https://github.com/nvdriver/nvdriver/tree/f8dcbbf8478791be1806ae69f0275dd20cf804cf) 是面向真实 NVIDIA GPU 的 Linux 内核驱动。这里重写可复验的内存、队列与 CUDA 应用调用路径，并保留诊断工具。

| 原版功能 | 本次实现 | 实际检查 | 仍有差距 |
| --- | --- | --- | --- |
| GPU 内存和命令提交 | `akgpu.ko`、隔离句柄、命令环、完成序号、队列反压与回收 | ARM64 Linux 6.12.123 虚拟机实际加载、收发、卸载，检查跨会话、失效句柄、越界和满队列 | 内核驱动操作软件缓冲区，未直接管理物理显存、固件和 GSP |
| CUDA 应用 | 自写 CUDA Driver ABI 子集、PTX 解释、流和上下文 | macOS 用户态、ARM64 和 x86-64 Linux 设备后端均逐项核对 1,172 个 FP32 结果，官方 ptxas 完成 sm_80 汇编 | 不接管系统驱动，未实现 NVIDIA RM/UVM、通用 CUDA 库或 PyTorch 支持 |
| 实机基准 | 同一份 C 与 PTX 用系统 NVIDIA 驱动执行 | `make gpu-test` 需有 NVIDIA 硬件，当前测试机未运行 | 尚缺真实显卡吞吐和兼容性数据 |
| 设备枚举与监测 | `aknv.ko`、PCI、SMI、快照差异 | 虚拟机实际读出 virtio GPU，NVIDIA 多卡与掉卡场景由示例数据覆盖 | 未实现 NVML 替代库 |
| 图形、桌面和视频 | 保留已装驱动 | 无硬件测试 | 未实现 Vulkan、DRM/KMS、NVENC/NVDEC |

计算接口参照 [CUDA Driver API](https://docs.nvidia.com/cuda/cuda-driver-api/group__CUDA__EXEC.html) 和 [PTX 规范](https://docs.nvidia.com/cuda/parallel-thread-execution/)。

接口参考 [Linux PCI sysfs](https://docs.kernel.org/PCI/sysfs-pci.html) 和 [NVIDIA SMI](https://docs.nvidia.com/deploy/nvidia-smi/index.html)。
