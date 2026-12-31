# Pocket Infer · 本地推理、前缀复用与多进程调度

用随包小模型看推理的每一步，或直接把本机的 R1-Distill-Qwen 权重交给 CPU、Apple GPU 或 CUDA 设备。推理代码在本目录里，加载权重时不执行模型仓库的 Python。

## 用笔记本试一次

需要 Python 3.12。在本目录执行以下命令。默认环境使用 NumPy，不下载大模型。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python engine.py '临海的鲜花：' '月湾的瓷器：' '水城的冰糕：' '花溪的图书：'
python engine.py '花溪的图书：JSON' --so "$(cat examples/gate.json)"
python engine.py '花溪的图书：' --draft-weights mini/predictor.safetensors
python benchmark.py
sh test.sh
```

小模型按城市选择取件门，按货物给出保管提示。它只学了这个合成任务，输入中的冒号是全角字符。下表四种搭配没有参加训练。

| 输入 | 预期输出 |
| --- | --- |
| 临海的鲜花： | 东门取件，注意保湿。 |
| 月湾的瓷器： | 南门取件，注意防震。 |
| 水城的冰糕： | 西门取件，注意冷藏。 |
| 花溪的图书： | 北门取件，注意防潮。 |

训练使用[另外 12 个组合](mini/eval.json)的自然语言和 JSON 版本。两个任务共享 58,920 参数主模型。`--so` 使用 [llguidance](https://github.com/guidance-ai/llguidance) 在采样前屏蔽不合法的词元。以下三种输出约束均有测试。达到最大长度时仍要检查 `finish_reason`，被截断的文本可能尚未满足语法。

```sh
python engine.py '临海的鲜花：' --so '{"schema_type":"regex","schema":"[东南西北]门"}'
python engine.py '月湾的冰糕：' --so '{"schema_type":"ebnf","schema":"root ::= \"南门\" | \"北门\""}'
python engine.py '水城的冰糕：JSON' --so "$(cat examples/gate.json)"
```

## 运行真实的 R1 蒸馏权重

```sh
python -m pip install -r device-requirements.txt
python engine.py --device mps --model /path/to/R1-Distill-Qwen.gguf --max-tokens 32 '中国的首都是'
python engine.py --device cpu --model /path/to/local-qwen2 --max-tokens 32 'The capital of France is'
```

[设备后端](qwen.py) 支持标准 RoPE 的 Qwen2 及 R1-Distill-Qwen，含 GGUF 内嵌分词器与单文件或分片 safetensors。GGUF 逐块解量化，合并 Q/K/V 以及门控和上投影，调用 PyTorch 的缩放点积注意力。模型常驻设备时，CPU 为 FP32，MPS/CUDA 为 FP16，内存要按展开后的参数和缓存估算。机器内存有限时请先用小模型。

用本地 Q4_K_M 的 R1-Distill-Qwen-1.5B 和 Apple GPU 测过英文、中文、代码和算术四条提示。每次给双方同样的前缀，再比下一个词元。在 64 个位置上，本机整段与逐步计算首选一致 64 次。与独立 llama.cpp CPU 的首选一致 63 次，参考答案在本引擎前五名中出现 64 次。不同的一次是参考前两名换位，参考对数概率差约 0.039。结果只描述这个量化文件和设备。

如需复测，可单独启动使用同一权重的 llama.cpp 服务，再运行下面的脚本。服务只收本机请求。

```sh
llama-server -m /path/to/model.gguf -ngl 0 -np 1 -c 512 --no-webui --host 127.0.0.1 --port 8080 -ctk f32 -ctv f32 -fa off
# 在另一个终端
python verify_gguf.py /path/to/model.gguf --device mps
```

### 对照原始 safetensors

使用 [R1-Distill-Qwen-1.5B 指定版本](https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B/tree/ad9f0ae0864d7fbcd1cd905e3c6c5b069cc8b562) 的 `model.safetensors`、`tokenizer.json`、`config.json` 和 `generation_config.json`。后一个文件给定开头词元 151646，基础配置里同名字段是 151643。命令只读本地目录。

```sh
python -m pip install -r device-requirements.txt transformers==5.27.1 torch==2.16.0
python verify_r1.py /path/to/DeepSeek-R1-Distill-Qwen-1.5B --device mps
```

在 M3 Pro 上先用 Transformers 的 Qwen2 缓存逐步推理，释放模型后再运行本项目的 [Qwen 后端](qwen.py)。原始权重为 BF16，两边均以 FP16、缩放点积注意力执行。用相同的四个前缀，每条取 16 个预测位置。

| 核对项 | 本机结果 |
| --- | --- |
| 整块 / 增量分别与 Transformers 比首选 | 64/64 和 64/64 |
| 整块与增量直接比较首选 | 64/64 |
| 整块与参考分数的平均 / 最大绝对误差 | 0.00408 / 0.046875 |
| 自由生成、固定选项、正则、EBNF、JSON Schema 同批运行 | 分别给出 Paris、北京、Tokyo、Paris 和 `{"capital":"Paris"}`。倒序复跑复用了 27 个输入词元，五个结果与首次相同 |

这一组数字只适用于上面的检查点和前缀，不能用来估算语言能力或生产吞吐量。量化 GGUF 使用不同的权重和参照实现，两组结果分开记录。

## 当成本地服务

```sh
python serve.py --batch 8 --cache-mb 32 --chunk 64
```

服务端用单个工作线程维护模型和缓存，接入线程解析文法、分词和入队。支持 `/v1/completions`、`/v1/chat/completions`、`/v1/models` 与 `/health`。聊天端点支持 R1 文本角色标记，小模型只读最后一条用户文本。有视觉编码器的 V4.1 可以接收交错的 `text` 和 `image_url` 内容段，图片只接受 `data:image/...;base64,...` 内嵌数据，不读取服务端文件路径或远端 URL。带图请求不复用文本前缀缓存。健康状态显示已缓存的词元、占用字节、前向次数和草稿接受情况。

```sh
curl -N http://127.0.0.1:8031/v1/completions \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"临海的鲜花：","max_tokens":20,"stream":true}'
curl http://127.0.0.1:8031/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"月湾的冰糕："}],"options":["南门","东门","北门","西门"]}'
```

`temperature` 默认为 0。指定正数后可用 `top_k`、`top_p` 和每条请求独立的 `seed` 控制采样。另支持 `so_args` 或 `response_format.type=json_schema`。同一批允许不同长度的输入和动态补位。前缀缓存只保存输入的中间状态，复用时复制到请求自己的缓存。多租户场景请分开启动服务，或设 `--cache-mb 0` 关闭跨请求缓存。

## 对照 DeepInfer 的计算路径

| [上游功能](https://github.com/deepseek-ai/DeepInfer) | 这里的实现及验证 |
| --- | --- |
| 模型与注意力 | [NumPy](model.py) 支持 DeepSeek-V2 的潜在注意力和 Qwen2 分组查询注意力。主模型每层每个词元只保存 20 个数，显式展开需要 112 个数。用 Transformers 小配置核对逐词与分段计算。 |
| V4.1 文本结构 | [Flash41](flash41.py) 实现滑窗、多层共享压缩键值、二级稀疏检索、带空槽的注意力、旋转位置、mHC、Engram 和专家路由。[权重读取](flash_weights.py) 支持本地索引分片、按需取专家和 FP4/FP8 分块解码。以缩小维度的测试权重验证环形缓存、跨块计算、候选筛选、词元回退。 |
| 图文输入 | [视觉编码器](vision41.py) 将图像切块，用二维旋转注意力和对齐层生成语言向量，保留起止与行标记。图片使用独立路由偏置，文本记忆查询不跨越图片。 |
| DSpark | [草稿头](dspark.py) 从指定主模型层读取隐藏向量，独立保存各阶段的窗口。噪声位置同时计算，每一位叠加前一候选词的低秩转移分数，用置信度控制提交长度。主模型逐位确认，遇到冲突回退。 |
| 轻量草稿 | [辅助预测器](predictor.py) 在本地示例上训练，一次给出最多五个后续词元，校正相邻词的转移分数，按置信度缩短草稿。也支持 `--draft-corpus examples/drafts.txt`。主模型一次验证一段，首次不符就回退到确认位置。提供错误草稿与采样一致性测试。 |
| 批处理与并行 | [调度器](engine.py) 合并相同位置的输入块和草稿，滚动接收不同长度的请求。[并行实验](parallel.py) 按输入成本分配多进程副本，按负载把选中的专家交给多个 CPU 进程，按原顺序合并。单个长上下文可分区并行计算注意力，在合并时只计入一次空槽。 |
| 结构化、可复现输出 | 支持正则、JSON Schema、EBNF、固定选项和独立随机数状态。检查混批、单条和带错误草稿的采样结果。 |

```sh
python parallel.py examples/requests.jsonl --replicas 2
python fixture41.py scratch-41
python engine.py --model scratch-41 --expert-workers 2 --max-tokens 6 '临海的鲜花：'
python engine.py --model scratch-41 --dspark --max-tokens 12 '花溪的图书：'
python engine.py --model scratch-41 --image /path/to/photo.png --max-tokens 6 '图中是<image>什么？'
```

`fixture41.py` 创建一个**缩小维度的随机测试模型**，只用于验证结构和数值流程，不会给出有语义的回答。滑窗只保留窗口长度与最多 17 个预留位置，压缩历史按来源层共享。基准测试中，16 个例子整批运行从第一版逐词输入的 17 次前向变为 11 次，加入随包学习型草稿后为 4 次。前向次数减少不一定让每台机器都更快，运行 `benchmark.py` 可查看同机五次测量的中位数。

### 长输入与分区计算

```sh
python engine.py --model scratch-41 --dspark --context-workers 3 --compact --expert-workers 2 --max-tokens 8 '花溪的图书：花溪的图书：花溪的图书：花溪的图书：花溪的图书：花溪的图书：'
```

- `--context-workers` 把每层注意力的键分给多个 CPU 线程，各自计算局部最大值、概率总和与加权结果，再按输入顺序合并。分区大小最多相差一行。测试覆盖不能整除的长度、空槽得分远大于输入，以及分区和整块的数值对照。
- `--compact` 为长输入启用有界回放。共享键值的来源层处理全部词元。后续消费层在输入阶段只重算末尾的窗口与回退余量。配置未指定分界时，这个实验把分界放在最后一个共享键值来源层之后。短输入保持完整路径，截断的结果不进入跨请求前缀缓存。
- 上例的随机小模型收到 37 个词元，后两层只接收末尾 22 个，因而节省 30 个单层词元计算。测试先完整计算、对较早的位置施加相同的可见性限制，再与省略这些计算的输出逐项对照，包括草稿与回滚。此模式会改变后层的可见历史，默认关闭。详情见[测试](test_flash.py)与[上游对照思路](https://github.com/deepseek-ai/DeepInfer/tree/cdd32f0ce5827ccdb817745d961d27c5353ec61e/examples/yoco)。

### V4.1 实际核对的范围

按 [V4.1-Flash 的公开配置和文件布局](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/tree/314113f8a7dadb388215396ba5fbee2c610a04d6) 及[推理说明](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/314113f8a7dadb388215396ba5fbee2c610a04d6/inference/README.md) 实现。可用下面的命令核对，需安装设备依赖与支持 FP8 E8M0 的 PyTorch，本机使用 2.16.0。

```sh
# 任选一条。第一条只读本地文件，第二条用 curl 读取官方仓库的元数据和指定行。
python verify_checkpoint.py --directory /path/to/DeepSeek-V4.1-Flash
python verify_checkpoint.py --public
# 用独立 PyTorch 实现复核视觉计算，无需大权重
python test_vision41.py --torch
```

1. 由配置推导 40 个文本层、32 个视觉层、3 个草稿阶段和其余参数的形状与数据类型。逐一读取 48 个分片头，96,085 个条目与索引及推导尺寸匹配。分词器的 129,280 个编号规范化后得到 99,092 个记忆编号。
2. 从 7 个真实矩阵读取 92 行，独立按位解码 BF16、FP8、FP4 与缩放因子，295,936 个数与推理加载器逐一相等。普通 FP8 缩放按 32 × 32 分块，记忆表按 1 × 32 分块。
3. 缩小模型用两层视觉网络接入六层文本和三层草稿头，检查换图、图文专家分流、错误草稿回退、缓存复用和 HTTP 输入。四张合成测试图的视觉向量与 PyTorch 对照，最大绝对误差约 0.00000173。

### 单独运行完整的 32 层视觉编码器

[视觉入口](vision41.py) 可以不加载语言模型，将一张图片变成对应的 5,120 维向量序列。给它本地检查点目录即可。针对上面指定的官方版本，只需要 `config.json`、`model.safetensors.index.json` 与第 1、2 个分片。首个分片提供视觉层和投影，第二个分片只用三个边界向量。这次复验使用通过完整性校验的第 1 个分片，并从第 2 个分片按范围读取这三个向量，合计加载 266 个张量。

```sh
# V41_DIR 指向本地权重目录。示例图来自第 01 项，亦可换成自己的本地图片。
python vision41.py "$V41_DIR" ../01-autoclip/examples/boat.png boat.npy
python test_vision41.py --checkpoint "$V41_DIR" ../01-autoclip/examples/boat.png
python test_vision41.py --checkpoint "$V41_DIR" ../01-autoclip/examples/portrait.jpg
```

本机先用 NumPy 逐层计算，再用 PyTorch 的 unfold、RMSNorm、缩放点积注意力与 GELU 独立计算同一组已解码权重。以包含换行和起止符的完整输出比较。数值是 CPU 计算路径之间的差异。

| 图片 | 输入小块 | 输出形状 | 平均绝对误差 | 最大绝对误差 |
| --- | ---: | --- | ---: | ---: |
| [横向帆船](../01-autoclip/examples/boat.png) | 1,536 | 189 × 5,120 | 2.24 × 10⁻⁷ | 7.76 × 10⁻⁶ |
| [竖向视频封面](../01-autoclip/examples/portrait.jpg) | 1,560 | 200 × 5,120 | 2.28 × 10⁻⁷ | 1.01 × 10⁻⁵ |

读回 `boat.npy` 可得到 176 组图块表示、11 个行分隔符和一对起止标记。该文件是视觉向量，没有经过完整语言模型生成文字。

全量 V4.1 权重声明大小为 510,286,023,000 字节。本次没有加载全部权重生成回答。计算时保留浮点中间值，未复现专用硬件的全程量化、跨机调度或生产吞吐。SM100、Ascend 950 与多机互连的检查见[硬件清单](../../docs/2026-12-31-原版功能对照/硬件验收.md)。

### 重训和独立核对

额外安装 `python -m pip install torch==2.16.0 transformers==5.27.1`。运行 `python verify_reference.py` 用临时随机权重将五种配置与 Transformers 的完整前向计算对照，涵盖 Qwen2 浮点与 BF16、DeepSeek-V2 两种路由和 YaRN。MPS 可用时还会对照显卡的分块结果。重训时依次执行 `python train_example.py` 和 `python predictor.py mini/predictor.safetensors`，它们会更新对应权重文件。日常 `sh test.sh` 无需安装 PyTorch。
