# 拾光 · 本地高光剪辑

给一段视频，得到可单独发布的片段、封面和按原顺序拼好的短片。打开 [6 秒示例](examples/reel.mp4) 看小火箭的发射和流星雨，或查看[选段时间表](examples/timeline.json)。

![发射与流星雨的六张连续画面](examples/frames.png)

## 用自带动画试剪

需要 Python 3.10+ 和能用 `libx264` 的 FFmpeg / ffprobe。以下命令都在本目录运行，无需安装 Python 包。

```sh
python3 examples/flight.py flight.mp4
python3 clip.py flight.mp4 --subs examples/flight.srt --length 3 --count 2 -o first-cut
```

`first-cut/reel.mp4` 是合辑，`clip-01.mp4` 等是单独的片段。每段另有一张中间帧 JPG。字幕会装入 MP4，并另存一份 SRT，方便后续编辑。根据播放器设置，可能要打开字幕轨。输出目录须为新目录。

## 用自己的视频

```sh
python3 clip.py talk.mp4 --length 20 --count 4 --keyword 转折 --analyze -o shortlist
python3 clip.py talk.mp4 --plan shortlist/timeline.json --portrait -o vertical
```

1. 第一步每半秒读一次低分辨率画面和音量。没有音轨的录像也能处理。
2. 字幕默认取视频中的第一条文字字幕，也可传 `--subs captions.vtt` 或 `--subs captions.srt`。需要转录时，先安装 [Whisper](https://github.com/openai/whisper)，再加 `--transcribe small`。首次转录可能下载模型。
3. 默认通过中英文关键词、情绪标点、音量和画面突变给片段打分，切断完整句子会扣分。用动态规划选出总分最高、互不重叠的片段，数量以 `--count` 为上限。分数供同片比较。
4. 可编辑 `timeline.json` 中的 `clips` 数组。`start`、`end` 单位为秒，`focus` 取 0 到 1，分别对应原画面左端到右端。第二步会按数组顺序剪，允许调序或重复使用同段素材。另传的字幕在这一步也要带上。
5. `--portrait` 用各段的运动重心决定水平裁剪位置，固定输出 720 × 1280。多人访谈可手调 `focus`。省略该开关时保留原始画幅。成片统一使用 30 fps H.264，有声音就附带 AAC。

## 让大模型读字幕

```sh
python3 clip.py talk.mp4 --subs talk.srt --model qwen3:8b -o model-cut
```

`--model` 会把每批最多 32 句字幕交给模型打分，替换文本规则，继续结合视听信号。默认连接本机 `http://127.0.0.1:11434/v1/chat/completions`，请换成本机实际已安装的模型名。使用其他兼容服务时设置 `HIGHLIGHT_API` 为完整请求地址，可选 `HIGHLIGHT_TOKEN`。只向该地址发送字幕和打分请求。要求模型按原句顺序返回 `{"scores":[0.2,0.9]}` 这类 JSON，缺项或非法分数会直接报错。

已安装 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 时，可把本地路径换成自己有权使用的 B 站或 YouTube 单条视频链接。下载文件只在本次任务的临时目录保存。此方式需要网络和平台允许访问。直接传本地文件时默认离线。

## 验证

`sh test.sh` 会现场生成视频，验证无声片、单独音量峰值、回填字幕、镜头重排、竖屏输出和本地模拟的模型接口。可选的外站下载、Whisper 和真实模型需自行配置。

按 [AutoClip](https://github.com/zhouxiaoka/autoclip) 所解决的问题独立编写。这一版专注于可脚本化的剪辑和二次调整，不含桌面时间轴、直播接入或自动发布。
