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

## 当成本地服务

```sh
python serve.py --batch 8 --cache-mb 32 --chunk 64
```

服务端用单个工作线程维护模型和缓存，接入线程解析文法、分词和入队。支持 `/v1/completions`、`/v1/chat/completions`、`/v1/models` 与 `/health`。聊天端点支持 R1 文本角色标记，小模型只读最后一条用户文本。健康状态显示已缓存的词元、占用字节、前向次数和草稿接受情况。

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
| 草稿和置信度 | [辅助预测器](predictor.py) 在本地示例上训练，一次给出最多五个后续词元，校正相邻词的转移分数，按置信度缩短草稿。也支持 `--draft-corpus examples/drafts.txt`。主模型一次验证一段，首次不符就回退到确认位置。提供错误草稿与采样一致性测试。 |
| 批处理与并行 | [调度器](engine.py) 合并相同位置的输入块和草稿，滚动接收不同长度的请求。[并行实验](parallel.py) 按输入成本分配多进程副本，按负载把选中的专家交给多个 CPU 进程，按原顺序合并。 |
| 结构化、可复现输出 | 支持正则、JSON Schema、EBNF、固定选项和独立随机数状态。检查混批、单条和带错误草稿的采样结果。 |

```sh
python parallel.py examples/requests.jsonl --replicas 2
python fixture41.py scratch-41
python engine.py --model scratch-41 --expert-workers 2 --max-tokens 6 '临海的鲜花：'
```

最后两行创建一个**随机测试模型**，只用于验证结构和数值流程，不会给出有语义的回答。滑窗只保留窗口长度与最多 17 个预留位置，压缩历史按来源层共享。基准测试中，16 个例子整批运行从第一版逐词输入的 17 次前向变为 11 次，加入随包学习型草稿后为 4 次。前向次数减少不一定让每台机器都更快，运行 `benchmark.py` 可查看同机五次测量的中位数。

### 验证范围

依据 [V4.1-Flash 配置](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/config.json) 和[参考推理说明](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/inference/README.md) 实现的可读文本路径，未跑过约 510 GB 的整套 V4.1 权重。当前没有视觉编码器和原版 DSpark 权重兼容，辅助预测器为独立实现。稀疏路径使用浮点中间值。没有验证 SM100、Ascend 950、CUDA 专用算子或多机互连，CPU 专家分发和缓存实验的数值不能外推为上游吞吐量。

### 重训和独立核对

额外安装 `python -m pip install torch==2.16.0 transformers==5.27.1`。运行 `python verify_reference.py` 用临时随机权重将五种配置与 Transformers 的完整前向计算对照，涵盖 Qwen2 浮点与 BF16、DeepSeek-V2 两种路由和 YaRN。MPS 可用时还会对照显卡的分块结果。重训时依次执行 `python train_example.py` 和 `python predictor.py mini/predictor.safetensors`，它们会更新对应权重文件。日常 `sh test.sh` 无需安装 PyTorch。
