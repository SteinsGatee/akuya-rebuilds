# 07 · 汇编推理、GGUF 实机模型和裸机启动

可以直接读取本地 Qwen2、Qwen3 稠密 GGUF，或把一份自训的微型模型装进 BIOS 镜像。两条路径都能在没有 NVIDIA 显卡的机器上运行。

## 用自己的 GGUF 生成文字

需要 Python 3.10 以上、NASM、C11 编译器和 Make 环境。权重留在本地，仓库不附带模型。用一个支持的 GGUF 文件替换下面的 `model.gguf`，例如 [官方 Qwen3 0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF) 或 DeepSeek-R1-Distill-Qwen-1.5B Q4_K_M。

```sh
python3 -m pip install -r requirements.txt
sh build-qwen.sh
python3 qwen.py model.gguf "The capital of France is" -n 16 --json
python3 qwen.py model.gguf "用一句话解释水蒸气。" --chat -n 96
```

`--temperature 0` 默认逐步选最高分，也可用 `--temperature 0.7 --top-p 0.9 --seed 7`。默认上下文 512 个词元、4 个工作线程，可分别通过 `--context`、`--threads` 调整。程序只映射模型文件并解包当前计算块，KV 缓存使用 FP32，空间为 `2 × 层数 × 上下文 × KV 头数 × 头宽 × 4` 字节。

Linux x86-64 默认调用 [NASM 运算内核](kernels.asm)。macOS 默认运行本机 C 版，同时编出 `build/qengine-x86`，在已装 Rosetta 的 Apple 芯片 Mac 上可加 `--engine build/qengine-x86` 比较汇编结果。Python 读取 GGUF 目录，完成字节级 BPE 和采样。[C 解码器](qengine.c) 负责并行投影、RMSNorm、分组查询注意力、RoPE、SwiGLU 和可复用的前缀 KV。Qwen3 按独立的每头维数做 Q/K 归一化，支持共享输出词表。

## 接入本机应用

```sh
python3 serve.py model.gguf --port 8080
```

另开终端调用接口。可把 `stream` 设为 `false` 取一次性 JSON，或向 `/v1/completions` 传入纯文本 `prompt`。

```sh
curl http://127.0.0.1:8080/v1/models
curl -N http://127.0.0.1:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"你好"}],"max_tokens":32,"stream":true}'
```

只监听本机，一次处理一个请求。支持多轮文本消息、流式 UTF-8 输出和停止词，聊天格式使用 Qwen 的 ChatML 或 DeepSeek 蒸馏模型的标记。

## 训练客服分类头

用 `类别<Tab>文本` 文件做监督训练，提取冻结模型各词的最后一层表示后取均值。分类头是独立文件，原 GGUF 可继续用于生成文字。x86 版本用汇编点积和向量更新计算多类 softmax 回归。

```sh
python3 classify.py model.gguf build/support.npz --fit examples/support.tsv
python3 classify.py model.gguf build/support.npz --text "这笔款什么时候能退回？"
```

用 1.5B 蒸馏模型和仓库里的十条练习数据训练后，分别输入“能帮我查一下快递吗”和“这笔款什么时候能退回？”，返回“物流”和“退款”。示例验证流程，生产分类要另备独立测试集。

## 与参考实现对照

先用单独安装的 llama.cpp 启动参考端，另开终端执行核对。上下文和权重需一致。

```sh
llama-server -m model.gguf -ngl 0 -np 1 -c 512 --host 127.0.0.1 --port 8081 \
  -ctk f32 -ctv f32 -fa off --no-repack -ub 1
python3 verify_qwen.py model.gguf --port 8081
```

[对照脚本](verify_qwen.py) 先检查四条固定的英文、中文、代码和算术输入的分词。然后每步都把参考端的词追加到两边的上下文，再比较下一词首选、前五名和参考词的对数概率。这样一次分歧不会改变后续输入。以下是 Apple M3 Pro 上的 x86-64 汇编版本与 llama.cpp b13852 的实测。每份模型都使用 4 组输入，每组 16 步。

| llama.cpp 的 CPU 设置 | 首选相同 | 本实现首选落在参考前五 | 平均绝对对数概率差 |
| --- | ---: | ---: | ---: |
| DeepSeek-R1-Distill-Qwen-1.5B Q4_K_M，单词元预填，不重排权重 | 64/64 | 64/64 | 0.0319 |
| 同一份 1.5B 权重，默认批量预填和重排权重 | 62/64 | 64/64 | 0.0350 |
| [Qwen3-0.6B Q8_0](https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/tree/23749fefcc72300e3a2ad315e1317431b06b590a)，单词元预填，不重排权重 | 63/64 | 64/64 | 0.0186 |

## 自训一个能从 BIOS 启动的模型

一份 NASM 推理程序，两种启动方式。输入 `sea`，Linux 可执行文件会接着写出 `sea carries a blue boat`。启动镜像默认用 `sky` 开头，电脑进入 64 位模式后自己算出 `sky carries a red kite`。换掉训练语料，结果也会变。

### 三步运行

需要 Python 3.10 以上和 NASM。Linux 可以用发行版的 `nasm`，macOS 可使用 Homebrew 的 NASM 2.16 或更新版本。

```sh
python3 -m pip install -r requirements.txt
sh build.sh
python3 emulate.py sea
```

最后一行会在 Unicorn 里执行刚刚组装好的 x86-64 Linux 程序。Linux x86-64 上可直接运行 `./build/forecast sea`，无需 Python 或 C 运行库。

### 从虚拟机启动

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

### 重新训练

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

## 原版功能对照

依据 [llm.asm 的仓库说明](https://github.com/alesha-pro/llm.asm/tree/171054338368f302e40abc57390d82e8d6297adb) 和 [CPU 引擎说明](https://github.com/alesha-pro/llm.asm/tree/171054338368f302e40abc57390d82e8d6297adb/01-qwen3-inference)。矩阵中的通过仅指列出的测试。

| 原版功能 | 本次实现 | 实际检查 | 仍有差距 |
| --- | --- | --- | --- |
| Qwen3 CPU 生成、量化算子与缓存 | GGUF v2/v3 稠密 Qwen2/3，F32、F16、BF16、Q4_0、Q8_0、Q4_K、Q5_K、Q6_K | 512 组矩阵行检查，两种结构均与独立 NumPy 全序列计算核对，另有上表实测 | 直接读取 GGUF，未兼容原版 asmbin、Qwen3.5 混合架构或 MoE |
| 汇编计算和并行推理 | SSE2 整数点积、向量更新，线程池分行、按需重用前缀 | x86 汇编与原生 C 均执行真实 1.5B 权重 | C/Python 参与调度与分词，未做到全流程纯汇编 |
| 训练 | 自训微型 Transformer，新增真实模型监督分类头 | 有限差分核对梯度，检查训练与保存后重载 | 分类训练冻结主模型，未实现大模型全量训练 |
| 本地流式 API | 文本、多轮消息、同步和 SSE 响应 | 本机 HTTP 验证流式/非流式一致、超长请求拒绝 | 单会话串行执行，未实现连续批处理或跨会话分页 |
| 裸机启动、显卡与应用运行 | 保留 BIOS 键盘输入、64 位 CPU 推理、VGA 输出 | QEMU 两次冷启动，验证超时与按键 | 裸机使用微型模型，未实现 UEFI、SM86/SM89 GPU、裸机网络和应用热更新 |

容器和量化布局参考 [GGUF 规范](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) 与 [GGML 块定义](https://github.com/ggml-org/llama.cpp/blob/master/ggml/src/ggml-common.h)。
