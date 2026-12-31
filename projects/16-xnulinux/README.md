# 16 · 在 Linux 上运行小型 Darwin 程序

用 Linux 的一个字符设备接收 Darwin ARM64 调用帧，查询进程、时间和机器信息，再通过 Mach 端口发送一条消息。内核模块和本地程序共用 [darwin.c](darwin.c) 里的实现。消息队列保存在每次打开设备时创建的会话中。

## 普通用户先运行

需要 C11 编译器和 Make，支持 Linux 和 macOS。此路径只在用户态执行。

```sh
make client
./client demo "风从南方来"
sh test.sh
```

第一行的 `Darwin arm64` 表示对客户程序呈现的系统类型，进程号、页大小、CPU 数量来自当前宿主。第二行会出现端口名、消息编号 42 和收到的文字。试试用不同长度的中文或英文替换参数。

## 在 Linux 测试机中加载

需要与运行内核匹配的头文件，源码目录绝对路径中避免空格。测试脚本在设置 `KDIR` 时编译模块，加载与卸载需要单独执行。

```sh
make client
make module
sudo insmod ./akdarwin.ko
sudo ./client --device selftest
sudo ./client --device demo "hello from arm64 Linux"
sudo rmmod akdarwin
make clean
```

`--device` 将调用帧发到 `/dev/akdarwin`。设备未加载时直接报错。内核测试会额外打开第二个会话，检查它读不到第一个会话的消息。单独编译可用 `make module KDIR=/path/to/kernel/build`。

## 执行 ARM64 Mach-O

[parcel.S](parcel.S) 是一份独立的 Mac 汇编程序。它先向内核查询系统名，然后申请一个 Mach 端口，把这个名字通过该端口发给自己，再把收到的字节写到标准输出。正确时只打印 `Darwin`。

另外三个程序覆盖虚拟内存、常规 C 库调用和文件处理。[memory.S](memory.S) 分配一页内存、写入数据、切换为只读、输出内容，再释放这页。[notebook.c](notebook.c) 用 `open`、`write`、`fsync`、`rename`、`read` 和 `unlink` 处理一段文字。[normalize.c](normalize.c) 将文本的 CRLF 和单独的 CR 统一为 LF。客户程序使用会话内的文件，只有明确指定的输入与输出会在会话和宿主之间复制。

这组例子使用同仓库的 [第 17 项](../17-wsm) 仿真 CPU。需要 Python、Unicorn 和 Clang，Linux 构建还需要 LLVM 的 `ld64.lld`。也可以直接从 Mac 复制已编译的 `build/parcel` 到 Linux。

```sh
python3 -m pip install -r ../17-wsm/requirements.txt
make test-guest
python3 run_macho.py build/parcel
python3 run_macho.py build/memory
# 以下程序需要从 Mac 编译得到
python3 run_macho.py build/notebook "纸飞机"
printf '一行\r\n二行\r' > build/original.txt
python3 run_macho.py --put build/original.txt input --get output build/normalized.txt \
  build/normalize input output
cat build/normalized.txt
```

`--put 本机来源 会话名称` 导入指定的普通文件。`--get 会话名称 本机目标` 只在程序成功退出后取回文件，已有目标会被拒绝。可以重复使用两项参数。客户程序拿到的是 `input`、`output` 这类名称，无法根据本机路径自行打开外部文件。这里的 CPU 执行上限为 3,200 万条指令，足够示例处理 1 MiB 输入。

`make test-guest` 在 Mac 自动编译并运行四个程序。Linux 用 Clang 和 LLD 编译两个汇编程序，也能运行从 Mac 复制的 C 程序。在已加载模块并可访问设备的 Linux 测试机里，用 `python3 run_macho.py --device build/parcel` 验证内核路径。程序通过 `svc #0x80` 发起 Darwin 调用。[run_macho.py](run_macho.py) 负责在客户内存与调用帧之间复制参数，`client frames` 保持同一个设备会话。输入输出与退出由仿真器处理，其余原始陷入交给第 16 项。只运行自己构建或信任的程序。

## 用桌面记事应用验证文件服务

第 17 项把 [DeskNote](../17-wsm/examples/DeskNote.m) 创建的原生控件映射到 Tk，本项目为同一个进程提供会话文件。Mac 和 Windows 的宿主都调用同一份 `darwin.c`。Windows 使用 [win_frames.c](win_frames.c) 通过二进制标准输入输出传帧，运行在用户态。Linux 还可通过 `--device` 选择已加载的内核模块。

在 macOS 14 以上用 Clang 编译记事应用。如果在 Windows 上运行，把 Mac 生成的 `build/DeskNote` 放到第 17 项的相同位置。在本项目目录执行以下命令。Windows 可在 Git Bash 使用 Clang 和含 Tk 的 Python 3.12，调用 Python 时用 `python`。

```sh
# 只在 Mac 上构建
(cd ../17-wsm && sh examples/build-note.sh)
# 两个平台均可访问同一个 ARM64 文件
python3 -m pip install -r ../17-wsm/requirements.txt
sh test_gui.sh
python3 run_macho.py --get desknote.txt saved.txt ../17-wsm/build/DeskNote
```

输入文字、回车保存、清空并读回，再关闭窗口，即可在新文件 `saved.txt` 看到保存的内容。下次使用 `--put saved.txt desknote.txt --get desknote.txt updated.txt` 可以继续编辑。导出只能指向未占用的名字。

[test_gui.py](test_gui.py) 会核对 9 个控件、回车绑定、复选框、按钮动作、中文和空格保留。它还会检查文件确实走了 C 调用通道，且只在指定的导出位置生成文件。测试中的 Mac 画面使用应用自己创建的控件，不捕获个人桌面。

## 用一次性虚拟机检查三个内核模块

在 x86-64 Linux 上准备匹配的内核、头文件、静态 BusyBox、C 编译器和 QEMU。下面的测试会把第 10 项的 `aknv.ko`、`akgpu.ko` 和本项的 `akdarwin.ko` 放进一个临时内存盘。只在没有网络和宿主磁盘的 QEMU 客户机中加载。程序完成后自动关机并删除内存盘。

```sh
export KDIR="/lib/modules/$(uname -r)/build"
make -C ../10-nvdriver module
make module
python3 verify_vm.py "/boot/vmlinuz-$(uname -r)"
```

若系统的内核文件仅管理员可读，给脚本传入已获授权的同版本可读副本。这个自动测试覆盖内核接口、进程间通信、设备队列和 PTX 计算。执行 Mac 应用另需上文的 Unicorn 和 Mach-O 测试程序。

## 调用约定

[darwin.h](darwin.h) 中的 `dw_frame` 包含参数寄存器 x0 到 x7、调用号 x16、进位标志和一个 1 KiB 数据区。指针参数使用数据区内偏移，0 表示空指针。用户程序通过 `ioctl(fd, DW_TRAP, &frame)` 传进整个帧。BSD 失败时设置进位标志并把 Darwin 错误号放入 x0。Mach 调用直接在 x0 返回状态或端口名。

| 调用 | 实现 |
| --- | --- |
| 3、4、5、6、10、33、41、90、92、95、128、199、201 | 会话内读写、打开关闭、删除、检查、复制描述符、F_GETFL、同步、改名、移动游标、截断 |
| 20、24、25、39、43、47 | PID、UID、EUID、父进程号、EGID、GID |
| 116、202 | gettimeofday 和只读 sysctl，支持 kern.ostype、hw.machine、hw.ncpu、hw.pagesize |
| −26 至 −29、−89 | 回复端口、线程、任务、宿主名及纳秒时基 |
| −10、−12、−14、−15 | 虚拟页分配、解除映射、整段保护、匿名映射 |
| −40 | 端口容量、收发状态和消息计数 |
| −16、−18、−19、−21 | 分配接收权、释放发送权、销毁接收权、插入发送权 |
| −31 | 内联 Mach 消息，支持 MAKE_SEND、COPY_SEND 和非阻塞收发 |

每次打开设备分配独立的文件、端口和地址表。最多 8 个内存文件，按需分配，每个上限 1 MiB，文件名是会话内键值，支持删除后通过仍打开的描述符继续读取。虚拟地址区上限 32 MiB，最多 16 段，内核处理区域分配与保护，CPU 仿真器按返回的页数实际映射与回收页面。通过 `mmap` 还可让共享同一设备描述符的进程访问一块 64 KiB 共享内存。设备 `read`、`write`、`poll` 提供 4 KiB 先进先出字节通道。

每个会话有 8 个端口，每个端口缓存 4 条消息。每条最多 256 字节，含 24 字节头，消息按 4 字节对齐。收到的消息还会带 8 字节基础尾部。测试覆盖队列顺序、端口释放、过期名称、缺少权限、数据区越界、接收缓冲区过短和队列已满。

Linux 设备路径支持带 `MACH_RCV_TIMEOUT` 的单独接收调用，最长 60 秒。一个进程等消息，另一个进程可通过继承的同一设备描述符发送，等待期间会释放锁。纯用户态路径和组合收发保持非阻塞。

## 原版功能对照

依据 [xnulinux 的架构说明](https://github.com/AFK-surf/xnulinux/tree/e1aacf6ce3018139ac3457b0e540056818fd3af1)。三个模块已在 ARM64 Linux 6.12.123 和 x86-64 Linux 两种隔离虚拟机里加载并测试。Apple Clang 编译的客户程序在 ARM64 环境中验证。

| 原版能力 | 本次实现 | 实际检查 | 仍有差距 |
| --- | --- | --- | --- |
| Linux 中提供 Darwin 运行环境 | 可加载内核模块、调用帧和 ARM64 客户程序桥 | 客户机编译、加载、调用并卸载模块，`parcel` 输出 Darwin | 使用自写调用层和 CPU 仿真，未启动 Apple XNU 或 launchd |
| 任务与进程间通信 | Mach 端口状态、收发权、队列、定时等待、共享会话 | 父进程等待，子进程发消息，另一个会话无法接收 | 只支持内联消息，缺少复杂描述符和跨任务权利转移 |
| 内存、映射与通道 | 匿名地址区、页保护、共享内存、字节通道和 poll | `memory` 输出 VM page，两个进程共享映射并完成通知 | 按整段管理，未实现完整 Mach VM、缺页和设备映射 |
| 文件和用户程序 | 内存文件、描述符、libSystem 导入、指定文件导入导出 | `notebook` 读取已改名并删除的文件，`normalize` 逐字节对照原生输出，检查 1 MiB 边界、超限与拒绝覆盖 | 会话结束数据释放，无 APFS、磁盘镜像或完整 dyld |
| 桌面、GPU、网卡、USB | 由宿主提供控制台和第 17 项的控件桥 | 实测 DeskNote 的 ARM64 回调与会话文件联动 | 未实现完整 WindowServer、Metal 桥、虚拟硬件和 macOS 桌面 |


接口编号与字段参考 [Apple BSD 调用表](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/syscalls.master)、[Mach 陷入表](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/kern/syscall_sw.c) 和 [消息定义](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/mach/message.h)。
