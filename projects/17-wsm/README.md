# 17 · Window Seat，让 Mac 应用拥有独立的 Windows 窗口

[原版 WSM](https://github.com/mxhm11cr/WSM/tree/869e370b91bfc2ffb1f3ead8d0b87a8e47b6b0c8) 在后台启动 macOS，服务端运行应用，Windows 负责合成窗口和回传输入。这里有两条使用路径。连接自己有权使用的 Mac，可以打开单个真实应用窗口。手边只有一台 PC，也可以直接运行下文的小型 ARM64 程序。

## 先看单窗口效果

Windows 需要含 Tk 的 Python 3.12 和 OpenSSH 客户端。从本目录运行以下命令。

```powershell
python -m pip install -r requirements.txt
python desktop.py --sample --app counter
```

点击右下方的 +1、滚动鼠标或按回车。窗口里的计数会变。去掉 `--app counter` 可先看应用库。示例只显示程序自己创建的内容。在 Windows 和 Linux 上使用独立的 [Python 计数器](examples/counter.py)，在 Mac 上先运行 `sh host/build.sh`，就能连接离屏 AppKit 控件。

## 连接自己的 Mac

1. 在 macOS 14 以上的 Mac 上安装命令行开发工具并保持图形会话登录。使用授权的 SSH 账户，先在 Windows 的 OpenSSH 配置中准备别名（例如 `desk-mac`）、密钥和已核对的主机指纹。连接使用严格的主机密钥校验，不会弹出密码框。
2. 在 Mac 的项目目录编译服务。只在首次设置时复制示例清单，已有清单可以直接编辑。服务按 SSH 会话启动，退出后不常驻、不监听额外端口。

```sh
sh host/build.sh
mkdir -p "$HOME/.local/bin" "$HOME/.config/window-seat"
cp build/seat-host "$HOME/.local/bin/seat-host"
cp -n host/apps.example.json "$HOME/.config/window-seat/apps.json"
```

3. 先用 `python desktop.py --host desk-mac --sample --app counter` 测试网络和原生 AppKit 传输，这一步不读取桌面。
4. 查看 [共享清单](host/apps.example.json)。`bundle` 指定允许的 Mac 应用，`launch` 表示没有已打开的窗口时是否允许启动，`control` 表示是否开放输入。示例列出计算器和文本编辑，默认只看。在 Mac 的隐私设置中按需授权相应的服务进行屏幕录制。要接收输入，还需显式设置 `control` 为 `true`、允许辅助功能，并在客户端勾选“允许输入”。
5. 在 Windows 执行以下任一命令。

```powershell
python desktop.py --host desk-mac
python desktop.py --host desk-mac --app calculator
```

每个应用独立打开，多个窗口时先选其中一个。画面缩放时保留宽高比，最小化时暂停请求。按 F11 或 Alt+回车切换全屏，Esc 退出全屏。按 Ctrl+V 贴入本地文字，按 Ctrl+C 请求复制目标控件选中的文字。这两项都需要已授权的控制连接。应用库可以在自己选定的目录保存 Windows 快捷方式。关闭查看器只断开传输，Mac 上的应用继续运行。

[Swift 服务](host/SeatHost.swift) 通过 ScreenCaptureKit 只捕获选定的窗口，窗口关闭后连接结束。输入前会检查进程、前台焦点和窗口位置。焦点改变时会暂停输入，可在 Mac 上切回原窗口后再启用控制。文件、按键和剪贴板不会在后台自动同步。普通消息使用一行 JSON，画面紧随其后，以 `bytes` 指定长度。相同画面可返回零字节。每次最多一个请求在途。

## 核对连接和界面

```sh
sh test.sh
# macOS 上额外测试真实的 OpenSSH 往返，仅连接临时本地服务
python3 -m pip install asyncssh
python3 test_ssh.py
```

SSH 测试只接受启动示例的固定命令，主机密钥、客户密钥和配置均在临时目录。Mac 的图形测试在含 Tk 的 Python 环境下可用 `SEAT_GUI_TEST=1 python3 -m unittest -v test_bridge`，Windows 默认就会执行。

## 在本机打开 Objective-C 记事窗口

[DeskNote.m](examples/DeskNote.m) 是一个使用 AppKit 和 Objective-C 运行时的 Mac 程序。它创建一个窗口和 9 个控件，支持输入中文、去掉两端空格、把英文字母转成大写、保存、清空和读回。文件名固定为 `desknote.txt`。

<img src="examples/desk-note.png" width="552" alt="DeskNote 原生 AppKit 界面，包含中文输入框、首尾空格选项、保存、读回、转大写和清空按钮">

图中是 Mac 上由 AppKit 绘制的原生界面。Windows 通过 Tk 显示同一组控件，外观随系统主题变化。

在 Apple 芯片 Mac 上用 Clang 编译一次。把生成的单个 `build/DeskNote` 文件复制到 Windows 上这个项目的 `build` 目录即可，无需复制任何系统框架。后两条命令在 Windows 上都可以用 `python` 代替 `python3`。图形窗口需要含 Tk 的 Python。

```sh
sh examples/build-note.sh
python3 -m pip install -r requirements.txt
python3 wsm.py build/DeskNote
```

1. 输入 `orbit 星桥`，回车保存。
2. 点“转大写”，会看到 `ORBIT 星桥`。用 Ctrl+S（Mac 为 ⌘S）保存。
3. 点“清空”后再点“读回”，文字会恢复。取消“自动去除首尾空格”再试一次。

在这个独立运行时里文件只在当前进程内保留。要保存到本机的指定位置，改用 [第 16 项的文件服务](../16-xnulinux#用桌面记事应用验证文件服务)。

### 这一个窗口是怎么跑起来的

[appkit.py](appkit.py) 读取类引用与 Objective-C 选择器，接收窗口尺寸、控件位置、文本和 [target/action](https://developer.apple.com/documentation/appkit/nscontrol/action) 注册信息。[cocoa_window.py](cocoa_window.py) 根据这些信息创建宿主控件。Mac 代码进入 `NSApplication.run` 时暂停，收到事件后在同一个 CPU 和内存里调用客户程序用 [class_addMethod](https://developer.apple.com/documentation/objectivec/class_addmethod%28_%3A_%3A_%3A_%3A%29) 注册的方法。关窗后从原调用点返回。转换、保存、清空和读取的逻辑都在 Mach-O 内。

`sh test.sh` 在 Mac 编译样例，在独立临时目录让原生 AppKit 和仿真运行时执行相同的七步操作，逐字节核对显示文字和最终文件。联动测试可通过 `(cd ../16-xnulinux && sh test_gui.sh)` 执行，使用同一份 Mac 可执行文件检查 Win32 或 POSIX 的 C 调用服务和 Tk 交互。

跨平台实测中，[macOS 26 任务](https://github.com/SteinsGatee/akuya-rebuilds/actions/runs/52975659218/job/164022147985) 先运行原生对照，再将 DeskNote 交给 [Windows 2025 任务](https://github.com/SteinsGatee/akuya-rebuilds/actions/runs/52975659218/job/164025341751)。Windows 核对下载内容后，使用同一份 ARM64 文件跑通控件交互和七步状态核对。两个任务均通过。

## 本地 Mach-O 运行时

在 Windows 上执行小型 ARM64 Mac 程序。加载器会打开 Mach-O 可执行文件或 `.app` 包，解析入口和动态链接信息，把 ARM64 指令交给 Unicorn 执行。程序调用受支持的系统函数时，运行时把它转成宿主的输入、输出或对话框。

## 在 Windows 试一张纸条

下载安装含 Tk 的 Python 3.12，在本目录的 PowerShell 执行以下命令。

```powershell
python -m pip install -r requirements.txt
python demo.py
python wsm.py --window build/Postcard.app "下车前记得带伞。"
python -m unittest -v test_wsm
```

会出现一张带中文正文的纸条。关掉提示框，在独立窗口里改参数，按回车就能重新执行。参数中有空格时用引号包起来。去掉 `--window` 可直接在终端查看标题、正文和退出状态。使用 `--input "abc"` 可以向程序的标准输入提供文字。

`demo.py` 用可读的指令编码组装一份专门给本运行时使用的未签名 Mach-O 样本。所有平台都可以生成它，无需下载 macOS 系统镜像。

## 用 Apple 工具链编译两个程序

在装有 Command Line Tools 的 Mac 上执行以下命令。将生成的 `build/basket` 和完整的 `build/Note.app` 文件夹复制到 Windows 后，使用同一条 Python 命令运行。

```sh
sh examples/build-mac.sh
python3 wsm.py build/basket 4 -2 31 stop 9
python3 wsm.py build/Note.app "请带上纸和笔。"
sh test.sh
```

- [basket.c](examples/basket.c) 逐个解析参数，遇到 `stop` 停止，结果为 `33 points`。它同时用到了动态函数绑定和数据指针重定位。
- [note.c](examples/note.c) 调用 Core Foundation 创建 UTF-8 字符串并显示单按钮提示。窗口模式使用 Tk 提示框，终端模式打印正文并按默认按钮处理。
- 在 Apple 芯片上，测试会对照原生程序的标准输出与退出码。Windows 还会启动自有测试窗口，用测试回调检查弹窗内容后关闭。

## 能运行的范围

| 部分 | 当前支持 |
| --- | --- |
| [加载器](macho.py) | 64 位小端 arm64，通用二进制的 arm64 切片，`LC_MAIN`、`LC_SEGMENT_64`、普通 64 位 chained fixups |
| [运行时](wsm.py) | 命令行参数、标准输入输出、退出、进程号、临时堆、内存与字符串处理、整数和字符串 printf、单调时钟 |
| [窗口](window.py) | 每个进程一个独立窗口，显示输出，修改启动参数，重新运行，显示单按钮消息 |

运行限制为 200 万条客户指令、8 MiB 临时堆、每路 1 MiB 输出。进程结束时统一回收临时堆。使用受信任的小程序，遇到未支持的导入会给出函数名。支持上述单窗口 AppKit 子集、动态注册的 Objective-C 动作方法和基础字符串消息。尚未覆盖通用 Objective-C 类元数据、ARC 生命周期、SwiftUI、Intel 或 arm64e 代码，也没有完整 macOS 桌面。本地模式适合编译后的小型工具和独立提示窗口。

格式参考 [Mach-O 加载命令](https://github.com/apple-oss-distributions/cctools/blob/main/include/mach-o/loader.h)、[dyld 链式重定位](https://github.com/apple-oss-distributions/dyld/blob/main/include/mach-o/fixup-chains.h) 与 [Unicorn 文档](https://www.unicorn-engine.org/docs/tutorial.html)。

## 原版功能对照

| 原版能力 | 本次实现 | 实际检查 | 仍有差距 |
| --- | --- | --- | --- |
| 后台 macOS 与应用服务 | 接入自有 Mac，按白名单列出和启动真实应用 | Swift 服务编译成功，通过本机的 OpenSSH 和临时密钥连接离屏 AppKit | 未自带 macOS 虚拟机安装器、恢复流程或 GPU 虚拟化 |
| 独立窗口 | 应用库、多窗口选择、窗口缩放、全屏、最小化暂停、静帧省流 | 原生离屏计数器、Tk 客户端、缩放后的坐标转换 | 未捕获个人桌面，跨物理设备的真实窗口帧率与兼容性待测 |
| 桌面集成 | 点击、拖动、滚轮、Unicode、常见快捷键、双向按需文字、Windows 快捷方式 | 示例帧经过 OpenSSH 往返，中文和点击正确传回。Windows 测试机实际生成并读回临时快捷方式 | 不提供整桌面模式、文件拖放、驱动器映射或完整系统菜单 |
| Windows 独立运行 | ARM64 指令仿真、动态导入、AppKit 多控件窗口、Objective-C 回调 | Apple Clang 的命令行、消息框、DeskNote 和第 16 项的四个客户程序 | 没有完整 AppKit、图形栈或 Intel 指令翻译，复杂 App 需连接 Mac |

接口参考 [单窗口过滤器](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/init%28desktopindependentwindow%3A%29)、[屏幕截图接口](https://developer.apple.com/documentation/screencapturekit/scscreenshotmanager)、[进程事件投递](https://developer.apple.com/documentation/coregraphics/cgevent/posttopid%28_%3A%29) 和 [OpenSSH](https://man.openbsd.org/ssh)。
