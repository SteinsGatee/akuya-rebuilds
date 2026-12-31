# 17 · Window Seat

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

运行限制为 200 万条客户指令、8 MiB 临时堆、每路 1 MiB 输出。进程结束时统一回收临时堆。使用受信任的小程序，遇到未支持的导入会给出函数名。当前不支持 AppKit、SwiftUI、Objective-C 消息分发、Intel 或 arm64e 代码，也没有完整的 macOS 桌面。与 [WSM](https://github.com/mxhm11cr/WSM) 相比，这里采用本地指令仿真和有限的 API 映射，适合编译后的小型工具和独立提示窗口。

格式参考 [Mach-O 加载命令](https://github.com/apple-oss-distributions/cctools/blob/main/include/mach-o/loader.h)、[dyld 链式重定位](https://github.com/apple-oss-distributions/dyld/blob/main/include/mach-o/fixup-chains.h) 与 [Unicorn 文档](https://www.unicorn-engine.org/docs/tutorial.html)。
