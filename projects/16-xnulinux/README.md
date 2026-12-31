# 16 · Darwin 的一小块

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

## 执行一个真正的 ARM64 Mach-O

[parcel.S](parcel.S) 是一份独立的 Mac 汇编程序。它先向内核查询系统名，然后申请一个 Mach 端口，把这个名字通过该端口发给自己，再把收到的字节写到标准输出。正确时只打印 `Darwin`。

这个例子可选用同仓库的 [第 17 项](../17-wsm) 仿真 CPU。需要 Python、Unicorn 和 Clang，Linux 构建还需要 LLVM 的 `ld64.lld`。也可以直接从 Mac 复制已编译的 `build/parcel` 到 Linux。

```sh
python3 -m pip install -r ../17-wsm/requirements.txt
make test-guest
python3 run_macho.py build/parcel
```

在已加载模块并可访问设备的 Linux 测试机里，用 `python3 run_macho.py --device build/parcel` 验证内核路径。程序通过 `svc #0x80` 发起 Darwin 调用。[run_macho.py](run_macho.py) 负责在客户内存与调用帧之间复制参数，`client frames` 保持同一个设备会话。输入输出与退出由仿真器处理，其余原始陷入交给第 16 项。只运行自己构建或信任的程序。

## 调用约定

[darwin.h](darwin.h) 中的 `dw_frame` 包含参数寄存器 x0 到 x7、调用号 x16、进位标志和一个 1 KiB 数据区。指针参数使用数据区内偏移，0 表示空指针。用户程序通过 `ioctl(fd, DW_TRAP, &frame)` 传进整个帧。BSD 失败时设置进位标志并把 Darwin 错误号放入 x0。Mach 调用直接在 x0 返回状态或端口名。

| 调用 | 实现 |
| --- | --- |
| 20、24、25、39、43、47 | PID、UID、EUID、父进程号、EGID、GID |
| 116、202 | gettimeofday 和只读 sysctl，支持 kern.ostype、hw.machine、hw.ncpu、hw.pagesize |
| −26 至 −29、−89 | 回复端口、线程、任务、宿主名及纳秒时基 |
| −16、−18、−19、−21 | 分配接收权、释放发送权、销毁接收权、插入发送权 |
| −31 | 内联 Mach 消息，支持 MAKE_SEND、COPY_SEND 和非阻塞收发 |

每个会话有 8 个端口，每个端口缓存 4 条消息。每条最多 256 字节，含 24 字节头，消息按 4 字节对齐。收到的消息还会带 8 字节基础尾部。测试覆盖队列顺序、端口释放、过期名称、缺少权限、数据区越界、接收缓冲区过短和队列已满。

与 [xnulinux](https://github.com/AFK-surf/xnulinux) 对应的是 Linux 内核里的 Darwin 调用和 IPC 子集。客户程序需通过这个调用帧接口接入。没有加载 Apple 的 XNU 内核，也不提供完整 macOS 用户空间、桌面、跨任务端口转移或阻塞式 IPC。

接口编号与字段参考 [Apple BSD 调用表](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/syscalls.master)、[Mach 陷入表](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/kern/syscall_sw.c) 和 [消息定义](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/mach/message.h)。
