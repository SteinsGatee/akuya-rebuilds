# 拾光 · 本地高光剪辑

把录像、回放或直播流变成一组可单发的片段和一条合辑。先看 [12 秒原片](examples/flight.mp4)、[横屏合辑](examples/reel.mp4)、[双语竖屏成片](examples/portrait.mp4)和[可再编辑的工程](examples/portrait.json)。

![横屏合辑的六帧](examples/frames.png)

## 先试一遍

推荐 Python 3.12、Tk 8.6、带 `libx264` 的 FFmpeg 和 ffprobe。安装 Pillow 后可烧录字幕并排版封面。普通剪辑只需 Python 和 FFmpeg。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python studio.py
```

1. 选「试剪样片」和「分析高光」。用自己的视频时点「选择视频」，可添加 UTF-8 编码的 SRT 或 WebVTT。已有文字字幕的录像会自动提取第一条文字字幕轨。
2. 点选候选片段，拖动时间轴两端的绿色手柄。点击时间轴定位，点「切开」把当前段拆成两段。也能新增、删除、上移、下移，用空格切换是否保留。
3. 点「字幕与标题」改播放头处的文字、封面标题和水平焦点。`0.5` 表示居中。没字幕时输入新文字会给这一段添加一行字幕。窗口每秒显示 12 帧，原片有音轨且安装了 ffplay 时可勾选「声音」试听。
4. 在「剪辑设置」里选输出画幅、跟踪和字幕样式。改动模型、关键词和分析范围后再点「分析高光」。分析会重新选段，已有手工改动先存工程。
5. 「导出 MP4」按列表顺序合并保留的片段。下次先选同一原片，再点「读工程」恢复字幕、片段顺序和构图。也能直接导入 [portrait.json](examples/portrait.json)。
6. 「批量」处理一个文件夹中已录完的视频和同名字幕，「链接录制」可下载单条点播视频或录制指定时长的直播。工程和成片均在本机。

## 命令行

```sh
python clip.py examples/flight.mp4 --subs examples/flight.srt --length 3 --count 2 -o first-cut
python clip.py examples/flight.mp4 --start 1 --end 5 --subs examples/flight.srt --analyze -o choices
python clip.py examples/flight.mp4 --plan examples/portrait.json -o vertical
python batch.py examples/batch.json -o schedule
```

`clip-01.mp4`、同名封面 JPG 和 SRT 可独立使用。`reel.mp4` 和 `reel.srt` 组成合辑。`timeline.json` 存原始秒数、构图、样式、字幕、标题与简介。`shots.csv` 列出源片和合辑中的位置。有字幕时会另存 `transcript.srt`。所有命令使用新的输出目录。

| 需要做什么 | 设置 |
| --- | --- |
| 分析一段访谈 | `--start 180 --end 900` 或 `--chapter 2`，选其一。时间表仍用原片的秒数 |
| 指定每条长度和最多条数 | `--length 20 --count 4`。`--keyword 转折` 可重复 |
| 取不同画幅 | `--layout original` 保持画面，`portrait` 竖屏，`square` 方形，`split` 取画面左右两侧上下排列 |
| 自动构图 | 竖屏或方形加 `--follow motion` 跟随局部轮廓与变化，或 `--follow face` 追踪最大正脸。后者需安装 `opencv-python-headless>=4.10,<5` |
| 手动构图 | 在工程里改 `focus`，取 0–1。分段移动镜头用 `track`，如 `[[0,0.3],[3,0.65]]`。有轨迹时以轨迹为准 |
| 烧录并配封面 | `--style studio`，另有 `night`、`news`、`plum`、`bold`、`ice`，也可传样式 JSON 或 ZIP。`--clean` 改用可关闭的字幕轨 |
| 打包自己的样式 | `python styles.py look.zip --sample examples/flight.mp4 --at 3` 根据该帧提取配色，或 `python styles.py look.zip --style ice`，内含样式与预览图。[样式样例](examples/night.zip) |
| 处理直播 | `python clip.py "直播流地址" --capture 300 -o stream` 从 HTTP/HLS、RTMP 或 SRT 流录制 300 秒，保留 `capture.mkv`。以实际可用时长为准 |
| 处理点播链接 | 安装 [yt-dlp](https://github.com/yt-dlp/yt-dlp)，把本地路径换成有权使用的一条 B 站或 YouTube 链接 |

自定义样式用 `ink`、`accent`、`paper` 三个十六进制颜色，`size` 为字号与短边比例，`position` 为字幕距顶边的相对中心位置。系统需有支持字幕字符的字体。可用 `HIGHLIGHT_FONT` 指定字体路径。

分析每半秒采一次画面与音量，组合字幕权重，减少从一句话中间剪断的情况。滑动窗口用累加和及单调队列计算。动态规划挑选总分最高、互不重叠的片段。用户编辑的时间表可重排、跳过和重复片段。

## 转录、翻译和看图

```sh
python -m pip install faster-whisper==1.2.1
python clip.py talk.mp4 --asr small --model my-model --translate 英语 --copy --style news -o talk-cut
python clip.py examples/flight.mp4 --vision my-vision-model --length 3 --count 2 -o vision-cut
```

- `--asr` 使用 [faster-whisper](https://github.com/SYSTRAN/faster-whisper)，可传本机模型目录或模型名，后者首次使用可能下载权重。按十分钟一段转录，保留原片时间。已装 Whisper CLI 时也可用 `--transcribe small`。
- `--model` 发送选区内的字幕做分句评分。`--copy` 生成标题和简介，`--translate` 增加第二行译文。`--vision` 才会把最多 120 张 320 像素宽的抽样图交给视觉模型。
- 模型服务须支持 Chat Completions 和 JSON Schema 输出。默认请求本机 `http://127.0.0.1:11434/v1/chat/completions`。用 `HIGHLIGHT_API` 设完整地址，可选 `HIGHLIGHT_TOKEN`。没有配置模型时默认离线处理本地视频。

## 用文字或图片在本机找镜头

[12 秒无字幕练习片](examples/scenes.mp4)依次画了帆船、仙人掌和篮球。用 [OpenCLIP ViT-B-32](https://huggingface.co/laion/CLIP-ViT-B-32-laion2B-s34B-b79K) 比较画面与查询的相似程度。模型权重单独准备，运行时只读本机文件。

![三个场景](examples/scenes.png)

```sh
python -m pip install -r requirements-search.txt
python clip.py examples/scenes.mp4 --find 'a green cactus in the desert' --length 3 --count 1 -o cactus
python clip.py examples/scenes.mp4 --reference examples/boat.png --length 3 --count 1 -o boat
```

若之前已在本机缓存上述模型，程序会从 Hugging Face 的 `refs/main` 定位 `open_clip_model.safetensors`。也可设置 `HIGHLIGHT_CLIP` 为这份权重的完整路径。模型没有随仓库分发，程序不会替你下载。只需镜头检索时，不用设置外部模型地址。

窗口里点「剪辑设置」，在「本机找画面」输入英文短语，或点「选图」提供一张参考图片，然后重新分析。该权重更适合英文，量词、复杂动作以及很短的细节可能匹配不准。长录像会自动降低抽样频率，每个选区最多约 1,200 帧。可用 `--start` 和 `--end` 缩小范围重查。

`timeline.json` 里的 `signals.clip_similarity` 是这一段的平均余弦相似度，不是命中概率。选段以当前视频内的相对相似度为主，结合画面变化、声音和字幕。没有目标画面时，仍会选出相对接近的片段。

[实际检索结果](examples/search-results.json)记录了三条英文查询、一张参考图、一次调换片段顺序后的复测。所有检查都禁止 Python 建立对外连接。用同一模型复验可运行 `python -m unittest -v test_search`。

## 录像队列和智能体

`python batch.py 录像目录 -o output` 自动匹配同名 SRT 或 VTT。按项目指定画幅、起止时间和发片日期见 [batch.json](examples/batch.json)。清单路径相对于清单所在目录。失败的录像会在 `queue.json` 写明原因，其他录像继续处理。修好源文件后给原命令加 `--resume`，已完成项目会跳过。`calendar.ics` 可导入日历，排期使用含时区的 ISO 日期，工具不会发帖。

`python mcp.py 工作目录` 通过标准输入输出提供 `clip_sources`、`clip_probe`、`clip_analyze`、`clip_render`、`clip_results` 五个工具。MCP 只接受工作目录内的本地文件。详见 [SKILL.md](SKILL.md)。

### 查看和修改排期

点窗口里的「排期」，选择批量输出目录，或含有 `reel.mp4` 和 `timeline.json` 的单个成片工程。合辑和每个独立片段都有一行。选中后可改标题、平台、时间、文案和状态，按周或状态筛选。桌面输入时间没有时区时采用电脑本地时区。点「保存排期」后，`posts.json` 保存编辑结果，`calendar.ics` 只含已排期事件。重新执行原任务的 `--resume` 会保留已改过的排期。

```sh
python postdesk.py schedule list --week 2027-01-02
python postdesk.py schedule set lift/clip-01 --channel 手机视频 --at 2027-01-02T19:00:00+08:00 --state scheduled
python postdesk.py schedule export todo.csv
python postdesk.py schedule import todo.csv
python postdesk.py schedule export my-week.ics
python postdesk.py schedule set lift/clip-01 --state posted
```

- `draft` 是草稿，`scheduled` 是已排期，`posted` 只表示你已经在平台上自行发布，`cancelled` 是取消安排。不会创建系统任务、联网发帖或读取平台账号。
- 同一平台同一时刻的多条记录会标黄。命令行填写的时间需带时区。导出的日历采用 UTC，日历软件可按本地时区显示。
- CSV 与 JSON 可以导入或导出整份清单。想在日历软件里拖动时间时，保留事件 UID，再将 ICS 导回。只更新本工程单次事件的时间或取消状态，忽略其他日历的事件和已手动发布的素材。ICS 不修改标题或文案。

## 与上游对照

按 [AutoClip 2026-12-30 的 README](https://github.com/zhouxiaoka/autoclip/tree/3cb261fb96c9547e4e0778becb1bddadae48e54b#readme) 独立实现。

| 上游场景 | 本次补齐 | 仍有差异 |
| --- | --- | --- |
| 导入、直播、AI 选片 | 增加时段、章节、定时录流、目录批处理、CPU 转录、文字找画面、参考图检索和视觉模型 | OBS 通过录像目录接入，尚无 OBS 插件或持续直播后台 |
| 构图、字幕、封面 | 增加平滑跟踪、双人分屏、双语、烧录、提色、样式包 | 正脸按大小选择，不判断谁在发言。六种基础样式，提取的是颜色 |
| 片段工作台 | 新增时间切分、排序、字幕、标题、工程读写和试听 | 桌面仍预览原始画幅，字幕样式和最终构图看导出结果 |
| 发布、自动化 | 增加批量断点续作、可编辑排期、CSV/JSON/ICS 往返和五个 MCP 工具 | 不绑定平台账号，不包含云端上传和社交平台定时发布 |

## 验证

运行 `sh test.sh`，再用 `python -m unittest -v test_studio` 走原生窗口。无桌面的 Linux 可用 `xvfb-run -a python -m unittest -v test_studio`。自动测试生成视频和本机 HLS 流，实剪后检查时长、编码、字幕、分屏、批量恢复、MCP 和 GUI 往返。模型接口使用本地测试服务。

另用一小时的低分辨率合成录像检查长时间轴，两处高光分别落在第 33 和 59 分钟。用真实的 tiny.en 转录本地生成的英文语音，DeepSeek-R1 1.5B 处理了示例字幕、标题和译文。示例成片中的译文已人工校对。另用本机 OpenCLIP 权重完成五次定向画面检索。第三方视频站、真实直播平台与远端视觉模型没有连线测试。
