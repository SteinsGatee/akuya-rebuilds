# 07 · 写在启动盘里的小模型

一份 NASM 推理程序，两种启动方式。输入 `sea`，Linux 可执行文件会接着写出 `sea carries a blue boat`。启动镜像默认用 `sky` 开头，电脑进入 64 位模式后自己算出 `sky carries a red kite`。换掉训练语料，结果也会变。

## 三步运行

需要 Python 3.10 以上和 NASM。Linux 可以用发行版的 `nasm`，macOS 可使用 Homebrew 的 NASM 2.16 或更新版本。

```sh
python3 -m pip install -r requirements.txt
sh build.sh
python3 emulate.py sea
```

最后一行会在 Unicorn 里执行刚刚组装好的 x86-64 Linux 程序。Linux x86-64 上可直接运行 `./build/forecast sea`，无需 Python 或 C 运行库。

## 从虚拟机启动

装有 QEMU 的机器可以直接从生成的硬盘镜像引导。

```sh
qemu-system-x86_64 -drive file=build/forecast.img,format=raw,if=ide,snapshot=on
```

启动后点进虚拟机窗口，在 **5 秒内** 敲第一个字母。输入 `sea`，按回车就会看到 `sea carries a blue boat`。输入首个有效字符后不再倒计时，可以按退格键修改。训练字表里没有的字符会被忽略。直接按回车或等 5 秒就自动演示默认前缀 `sky`。每次启动生成一句，关闭窗口即可退出。

不用图形界面时，用以下命令在终端里看自动演示。模型完成后通过 QEMU 的调试端口退出，返回值 33 表示本示例正常完成。

```sh
qemu-system-x86_64 -display none -no-reboot -debugcon stdio \
  -device isa-debug-exit,iobase=0xf4,iosize=1 \
  -drive file=build/forecast.img,format=raw,if=ide,snapshot=on
```

## 重新训练

```sh
printf 'mint grows by the window\nmaple grows by the river\n' > plants.txt
sh build.sh plants.txt --prompt mint
python3 emulate.py maple
```

每行一条训练样本，最多 31 个可打印的 ASCII 字符。模型用字符 0 表示开头和结尾。输入前缀必须来自训练字表，含糊的前缀会沿当前最大分数继续生成。运行 `sh test.sh` 会重新训练默认语料。

| 文件 | 做什么 |
| --- | --- |
| [train.py](train.py) | NumPy 手写反向传播和 Adam，导出行优先浮点权重 |
| [decode.inc](decode.inc) | SSE 计算单头因果注意力，缓存过去的 K/V，经过两层前馈网络后逐字选取最大分数 |
| [linux.asm](linux.asm) | 直接写出带独立代码、工作区的 ELF64 文件，使用系统调用输出和退出 |
| [bios.asm](bios.asm) | 通过 BIOS 读盘和接收键盘输入，建立页表，切换到 64 位模式，写 VGA 和调试口 |

默认模型只有 3,072 个参数、16 个通道、32 个位置，用于观察训练、组装、推理和启动的全过程。它学习这份小语料，未加载 Qwen 权重，也不依赖独立显卡。汇编用重复平方近似 softmax 中的指数，Python 训练使用标准指数，接近并列的候选字有可能不同。

测试逐行比较 NumPy 和汇编结果，检查未训练的前缀、无效输入、有限差分梯度和启动镜像输出。安装 `qemu-system-x86_64` 时还会完整引导 BIOS 两次，分别检查无人输入的自动演示和虚拟键盘输入、退格、回车。在 Linux x86-64 上额外执行原生 ELF。思路来自 [llm.asm](https://github.com/alesha-pro/llm.asm)，语料、训练器和汇编实现均独立编写。
