# 拾光 · 本地高光剪辑

在本目录运行下面这条命令，打开剪辑窗口。

```sh
python3.12 studio.py
```

也可以用带 Tk 的 `python3 studio.py`。需要 Python 3.10+、Tk 8.6+ 和含 `libx264` 的 FFmpeg、ffprobe。运行 `python3.12 -m tkinter` 可检查 Tk 是否可用。窗口只读取本地文件，不启动网络服务。

## 第一次试剪

1. 点「试剪样片」，程序会在本机画一段 12 秒的小火箭动画并载入字幕。用自己的视频时点「选择视频」，有外部 SRT 或 VTT 时再点「添加字幕」。
2. 设置每段约多少秒和最多几段，点「分析高光」。右侧列出候选片段，下方显示它们在原片中的位置。
3. 点一行，再点「预览此段」。拖动时间轴上绿色的两个手柄，或输入起止秒数后按回车。点「还原」恢复该段的推荐时段。在时间轴上点按定位，再点「播放原片」从那里开始播放。
4. 取消「保留此段」可跳过当前片段。选中列表时也可以按空格。右侧会显示保留数量和合辑总时长。重新分析会重选所有片段。
5. 点「导出 MP4」选择新文件名，完成后点「打开成片」。软件按列表顺序合并保留的片段，重叠的部分会各播放一次。需要竖屏时，导出前勾选「竖屏 9∶16」。

窗口使用每秒 12 帧的静音预览，显示原始画幅。要听声音请点「打开原片」。成片保留原有声音，有字幕时会随时间段一起裁切。

打开 [6 秒示例](examples/reel.mp4) 看发射和流星雨，或查看[选段时间表](examples/timeline.json)。

![发射与流星雨的六张连续画面](examples/frames.png)

## 用命令行批量剪辑

要得到每个片段、封面、独立字幕和可编辑的时间表，使用命令行。以下操作不依赖 Tk，也无需安装 Python 包。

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

桌面流程测试运行 `python3.12 -m unittest -v test_studio`。Linux 无显示器时，安装 Tk、Xvfb 和 xauth 后使用 `xvfb-run -a python3 -m unittest -v test_studio`。测试用原生控件选择生成的样片、分析、拖动两端、跳过一段，导出 2 秒视频并检查字幕时间。文件对话框和系统播放器由测试替代，避免在测试时打断操作。

按 [AutoClip](https://github.com/zhouxiaoka/autoclip) 所解决的问题独立编写。
