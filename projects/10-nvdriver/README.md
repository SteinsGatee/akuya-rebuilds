# 10 · NV Probe 驱动与计算实验

同一份 C 程序和两段 PTX 可以在 CPU、Linux 软件设备、Apple GPU 或已有的 NVIDIA 驱动上运行。每条路径都用相同输入，逐元素核对向量和矩阵的计算结果。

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

### 在 Mac 的 GPU 上跑

安装 Apple 命令行开发工具后，在本目录执行以下命令。Metal 在运行时编译着色器，无需下载 CUDA 工具包。

```sh
make metal-test
```

也可以单独运行 `./build/workload --metal` 看计算和拷贝结果，用 `./build/check --metal` 检查事件、地址边界及批量执行。

[PTX 解析器](compute/ptx.c) 把参数、寄存器、指令和跳转标签解析成数字。[Metal 后端](compute/metal.m) 按这些指令生成 Metal Shading Language，构建计算管线后按原有的三维网格派发线程。输入 PTX 里的函数名或文本不会插入着色器源码。检查程序还用两个同名、算式不同的内核做连续计算，确认第二次执行读到前一次的结果。

| Apple M3 Pro 实测 | 提交到硬件 | CPU 逐项核对 |
| --- | ---: | ---: |
| SAXPY | 8 × 128 个线程 | 1,003 / 1,003 |
| 矩阵乘法 | 2 × 2 个线程组，每组 8 × 8 个线程 | 169 / 169 |
| 设备内拷贝 | 两块 GPU 私有缓冲区之间交替复制 31 次，每次 512 KiB | 回读 131,072 个 32 位字，全部相同 |

两次示例派发合计 1,280 个线程。每批都将存活的逻辑缓冲区打包，经 Metal 的复制命令上传到 GPU 私有缓冲区，完成后再回读到共享暂存区。两项合计上传和回读各 18,752 字节。32 MiB 是本工具为每个上下文设定的逻辑容量，Metal 的 `recommendedMaxWorkingSetSize` 另列显示。Apple 芯片使用统一内存。

`event span` 使用宿主单调时钟，覆盖两个事件之间的调度、计算和等待。`GPU ms` 来自 Metal 命令缓冲区的开始与结束时间。另列的 `Metal blit` 带宽只计算该小批量拷贝的有效载荷，受缓存和设备调度影响，不代表整机内存的峰值带宽。

这里使用 Apple GPU 和 Metal API 执行翻译后的指令。仍需真实 NVIDIA GPU 才能验证原生 CUDA 驱动、固件或显存管理。Mac 上的 `sh test.sh` 会一并运行 Metal 测试。只有没有可用 Metal 设备时跳过硬件部分，单独运行程序会返回 77。编译或执行错误仍会使测试失败。

### 软件驱动

`make all` 生成名为 `libakcuda` 的共享库，程序通过 [akcuda.h](compute/akcuda.h) 接入。它按顺序执行 PTX 指令，支持线程和块坐标、分支、整数算术、全局内存、FP32 加法、乘法和融合乘加。每个 PTX 文本包含一个入口，最多 16 个参数、256 条指令。同步时才执行已提交网格，所有流共用一个有序队列。未支持的指令直接返回错误。

事件接口包含 `cuEventCreate`、`cuEventRecord`、`cuEventQuery`、`cuEventSynchronize`、`cuEventElapsedTime` 和 `cuEventDestroy_v2`。软件与 Metal 后端都把事件作为队列内的标记。未完成时查询会返回 `CUDA_ERROR_NOT_READY`，同步调用会处理当前上下文的有序队列。多个流按提交次序串行处理，未提供独立并行流。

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
| CUDA 应用 | 自写 CUDA Driver ABI 子集、PTX 解释、流、事件和上下文 | macOS 用户态、ARM64 和 x86-64 Linux 设备后端均逐项核对 1,172 个 FP32 结果，官方 ptxas 完成 sm_80 汇编 | 不接管系统驱动，未实现 NVIDIA RM/UVM、通用 CUDA 库或 PyTorch 支持 |
| GPU 实机运行 | 同一份 PTX 经过共享解析器翻译成 Metal 着色器 | M3 Pro 派发、回读、1,172 个 FP32 结果、设备内拷贝、跨内核依赖和越界错误均通过 | 仅支持所列 PTX 子集，无共享内存或线程块同步指令 |
| NVIDIA 实机基准 | 同一份 C 与 PTX 可链接系统 NVIDIA 驱动 | `make gpu-test` 需要 NVIDIA 硬件，当前测试机未运行 | 尚缺实体 NVIDIA 卡上的吞吐和兼容性数据 |
| 设备枚举与监测 | `aknv.ko`、PCI、SMI、快照差异 | 虚拟机实际读出 virtio GPU，NVIDIA 多卡与掉卡场景由示例数据覆盖 | 未实现 NVML 替代库 |
| 图形、桌面和视频 | 保留已装驱动 | 无硬件测试 | 未实现 Vulkan、DRM/KMS、NVENC/NVDEC |

计算接口参照 [CUDA Driver API](https://docs.nvidia.com/cuda/cuda-driver-api/group__CUDA__EXEC.html) 和 [PTX 规范](https://docs.nvidia.com/cuda/parallel-thread-execution/)。

Metal 接口参考 [运行时编译](https://developer.apple.com/documentation/metal/mtldevice/makelibrary%28source%3Aoptions%3A%29)、[派发线程组](https://developer.apple.com/documentation/metal/mtlcomputecommandencoder/dispatchthreadgroups%28_%3Athreadsperthreadgroup%3A%29) 与 [GPU 开始时间](https://developer.apple.com/documentation/metal/mtlcommandbuffer/gpustarttime)。

接口参考 [Linux PCI sysfs](https://docs.kernel.org/PCI/sysfs-pci.html) 和 [NVIDIA SMI](https://docs.nvidia.com/deploy/nvidia-smi/index.html)。
