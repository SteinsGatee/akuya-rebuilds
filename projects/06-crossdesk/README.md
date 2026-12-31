# 同窗 · 单屏共享与多设备查看

浏览器、终端或本机 MCP 客户端可以连到正在共享的电脑。真实桌面需要共享方在前台确认。键鼠、其他显示器、文件、剪贴板和系统输出声音分别授权，连接码只用一次。

![练习桌面的实时视频、画质设置和中文输入](examples/webrtc.png)

## 一台电脑就能试

需要 Python 3.12、Node.js 24 和 Chrome。macOS / Linux 在本目录执行以下命令。Windows 请将激活命令换成 `.venv\Scripts\activate`。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
npm run build
mkdir shared
python share.py --demo --control --folder shared --clipboard
```

打开终端给出的网址，粘贴一次性连接码。两块练习屏幕都是程序绘制的，按键和剪贴板只改变练习内容。文件功能真的会读写你选择的 `shared` 目录，请放入一份可用于测试的文件。

1. 点击「画面」切到第二块显示器。JPEG 通过同一条 WebSocket 传输。VP8 和 H264 使用 WebRTC，要求两端可直接互通 UDP。练习桌面的点击会随声音轨传输，可点声音按钮听。
2. 键鼠模式下点击画面即可输入，按 Esc 释放键盘。手机上可用「文字」面板发一行中文。「切换只读」使浏览器停止发送键鼠操作。
3. 缩放显示或全屏查看，点相机保存共享端的原始 PNG。右侧毫秒数是控制通道的往返时间。
4. 点击「文件」浏览子目录、新建目录、上传或下载。支持拖入文件和取消传输。新内容不会覆盖同名文件。剪贴板只响应显式的读取与写入。
5. 点「结束共享」后本次连接码和文件授权同时失效。

## 分享真实桌面

在共享电脑运行 `python share.py`。默认只共享一个显示器，仅可查看，只监听本机。下面的能力按需要在启动时选择。

| 选项 | 本次授权 |
| --- | --- |
| `--control` | 允许触控、鼠标移动、按键、滚动和单行文本输入 |
| `--monitors` | 允许来访者切换系统列出的显示器 |
| `--folder /path/to/folder` | 双向传输选定目录的文件，独立于键鼠权限，拒绝隐藏路径、符号链接和越界访问 |
| `--clipboard` | 允许来访者主动读取文字，同时有控制权限时可写入。Linux 需配置 pyperclip 支持的系统剪贴板工具 |
| `--monitor NAME.monitor` | 经支持 PulseAudio 的 FFmpeg 读取指定系统输出监视器。用 `pactl list short sources` 查名称 |

局域网访问可给共享端指定地址及受信任证书，例如 `python share.py --host 192.168.1.20 --cert cert.pem --key key.pem`。也可使用已授权的 SSH 连接在查看端执行 `ssh -N -L 8787:127.0.0.1:8787 用户名@共享电脑地址`，然后打开 `http://127.0.0.1:8787`。后者应选 JPEG，来源显示为本机。

来访时，本机终端显示设备、连接来源和权限。只把一次性连接码交给对方，输入 `YES` 同意后才会采集画面。在本机终端输入下表中的字母并回车。

| p | v | c | q |
| --- | --- | --- | --- |
| 暂停画面、输入和文件访问，再按继续 | 立即收回键鼠控制 | 恢复此前已同意的控制 | 断开会话 |

操作系统需允许录屏。macOS 上的控制模式还需要辅助功能权限。Linux 原生捕获支持 X11，Wayland 受合成器权限限制。

## 同时看两台电脑

![同一浏览器中的两台独立测试桌面](examples/wall.png)

开两个共享端，分别指定 `--port 8787` 和 `--port 8788`。用第三个终端执行以下命令，逐个输入连接码。网页模式会在本机显示独立查看码，点一块屏幕放大，再返回总览。

```sh
python client.py gallery http://127.0.0.1:8787 http://127.0.0.1:8788
```

每台主机独立批准。只有在启动 gallery 时加 `--allow-clicks`，且对应主机允许控制时，放大后点击才会传给它。命令行还提供 ANSI、Kitty 画面及 PNG 存档。以下每条命令都要配对一个新会话。

```sh
python client.py wall http://127.0.0.1:8787
python client.py kitty http://127.0.0.1:8787
python client.py snapshot http://127.0.0.1:8787 --out desktop.png
```

## 给 Agent 看已批准的屏幕

MCP 使用本地标准输入输出。由操作者指定地址，并通过临时环境变量 `PAIRDESK_CODE_1`、`PAIRDESK_CODE_2` 等按顺序传入本次连接码。命令为 `python client.py mcp http://127.0.0.1:8787`。Client 在进入工具循环前完成配对，工具无法新增设备或读取连接码。提供 `desk_list`、`desk_preview`、`desk_screen`。额外允许点击时才提供 `desk_click`，并且主机仍可以随时收回控制。

## 原版对照与验证

对照 [CrossDesk](https://github.com/kunkundi/crossdesk)。实现了同一授权通道上的浏览器和终端访问、多设备墙、按设备控制、移动触控、切屏、两种实时视频编码、音轨、文件与文字传输，以及有限的 MCP 操作。单台主机一次接受一位操作者，画质三档、帧率上限 30。没有无人值守接管、设备 ID 公网穿透、HEVC/AV1 硬件编解码、原生手机安装包或 144 Hz 路径。

在虚拟环境执行 `sh test.sh`。测试会验证错误连接码、主机拒绝、会话独占、暂停与收权、文件路径和双向字节一致性、两台主机的独立权限，再用真实浏览器检查 JPEG、VP8、H264、音轨存在、桌面键盘和手机触控。Linux 另装 Xvfb、xauth 和 Tk 后运行 `python verify_x11.py`，隔离显示器内的实际按键或点击会改变窗口颜色，随后读取原生截图检查变化。未用个人主屏幕、私人剪贴板或真实系统音频做验证。

入场使用 GSAP、Lenis 和按 [React Bits AnimatedContent](https://reactbits.dev/animations/animated-content) 交互改写的组件，见[组件许可](src/LICENSE.react-bits.txt)。
