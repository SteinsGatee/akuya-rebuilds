# Pocket Infer · 用 CPU 看懂一批请求如何共同推理

一个可在笔记本上运行的推理引擎。随包提供自己训练的 49,800 参数小模型。它按城市选择取件门，按货物给出保管提示。推理时只需要 NumPy、safetensors 和 tokenizers，装完依赖即可离线跑。

## 用四个没参与训练的组合试试

建议用 Python 3.12。进入本目录后执行以下命令。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python engine.py '临海的鲜花：' '月湾的瓷器：' '水城的冰糕：' '花溪的图书：'
python benchmark.py
sh test.sh
```

| 输入 | 预期输出 |
| --- | --- |
| 临海的鲜花： | 东门取件，注意保湿。 |
| 月湾的瓷器： | 南门取件，注意防震。 |
| 水城的冰糕： | 西门取件，注意冷藏。 |
| 花溪的图书： | 北门取件，注意防潮。 |

训练只见过其余 12 个组合，所有样本都在 [eval.json](mini/eval.json)。小模型只学习了这个任务。用例的最后一个符号是中文冒号。四行一起输入时，每次前向计算会推进四个请求，整个过程需要 17 次前向计算。基准测试分别用 1、4、8、16 个位置重复五轮，报告中位耗时、每秒生成词元数和答对数量，速率包含结束标记。

## 当成本地服务

```sh
python serve.py --batch 8
```

在另一个终端执行下面的请求。每生成一小段内容就返回一次。去掉 `stream` 字段可取整份结果。

```sh
curl -N http://127.0.0.1:8031/v1/completions \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"临海的鲜花：","max_tokens":20,"stream":true}'
```

- `GET /health` 显示正在推理、排队以及曾经同时处理过的请求数。
- `temperature` 默认 0，选择得分最高的词元。设为正数后可用每条请求独立的 `seed` 复现实验。
- 在 JSON 中加上 `"options":["东门","西门","南门","北门"]` 能限制输出。每一步只接受仍能拼出候选答案的词元。

## 读源码

[model.py](model.py) 独立实现两条前向路径。DeepSeek-V2 的多头潜在注意力将键的上投影合入查询，把值的上投影放到注意力求和之后。每层每个词元缓存 12 维压缩量和 8 维位置键，共 20 个数。普通展开方式需要 4 个头各存 16 维键与 12 维值，共 112 个数。混合专家按选中的专家对批内行分组计算。Qwen2 走分组查询注意力，支持 R1 蒸馏版所用的架构。

[engine.py](engine.py) 中的 `tick` 每轮为每个活跃请求推进一个词元。已有请求结束或取消后，下一轮补入排队请求。不同长度使用各自的缓存偏移和掩码。[serve.py](serve.py) 让多个 HTTP 客户端共用同一个调度器。

## 加载自己的权重

`python engine.py --model /path/to/local-checkpoint '你的提示'`。目录应有 `config.json`、`tokenizer.json` 及单个 `model.safetensors` 或按 Hugging Face 命名的分片。只读本地数据文件，无远程代码。支持 F32、F16，导入 BF16 另需 PyTorch。推理统一转为 FP32，内存至少约为参数量乘 4 字节，此外还需要缓存和临时空间。接收普通文本提示，不自动应用对话模板。

已用小规模 [DeepSeek-V2](https://huggingface.co/deepseek-ai/DeepSeek-V2-Lite/blob/main/config.json) 和 [Qwen2](https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B/blob/main/config.json) 结构核对前向输出，覆盖两种专家路由、YaRN 和 BF16 加载。支持 softmax 贪心或分组选择、无二次归一化的专家路由。未验证完整大权重。与 [DeepInfer](https://github.com/deepseek-ai/DeepInfer) 相比，这里实现的是本机批量推理与请求调度，范围不含 V4.1、专用 GPU 算子或多机并行。

## 重训和对照

额外安装 `python -m pip install torch==2.16.0 transformers==5.27.1`。运行 `python verify_reference.py` 会用临时随机权重将五种配置的逐词输出与 Transformers 对照。`python train_example.py` 会重训并更新 `mini/` 下的权重、词表、配置和逐词参考值。日常的 `sh test.sh` 直接使用随包参考值，也会验证并发服务、流式输出、采样复现和不同长度的请求插入。
