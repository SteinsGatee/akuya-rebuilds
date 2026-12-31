# 同窗 · 一次一人共享屏幕

一台电脑在终端里发起共享，另一端用浏览器观看。主机决定是否允许操作，连接码仅供一次会话使用。灵感来自 [CrossDesk](https://github.com/kunkundi/crossdesk)。

![浏览器控制练习桌面](examples/practice.png)

## 第一次，先用练习桌面

准备 Python 3.12、Node.js 24。macOS 和 Linux 下运行以下命令，Windows 把激活命令换成 `.venv\Scripts\activate`。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
npm run build
python share.py --demo --control
```

在浏览器打开终端显示的网址，粘贴一次性连接码。点画面、按键、试试切换只读。练习画面由 Python 绘制，所有操作仅在示例中生效。按 Esc 让键盘回到浏览器，点「结束共享」断开。

## 共享自己的电脑

1. 共享端运行 `python share.py` 允许查看。需要授予对方键鼠操作时，改用 `python share.py --control`。默认只监听本机。
2. 从另一台电脑连接时，可在已获授权的 SSH 连接里转发本地端口 `ssh -N -L 8787:127.0.0.1:8787 用户名@共享电脑地址`。然后打开 `http://127.0.0.1:8787`。也可以在共享端指定内网地址和受信任的 HTTPS 证书，例如 `python share.py --host 192.168.1.20 --cert cert.pem --key key.pem`。
3. 只把连接码交给对方。请求到达后，终端显示来源地址及权限。输入 `YES` 才会采集第一帧，其他回答会拒绝本次请求。使用转发时来源会显示为本机。任何时候都可在本机终端按 Ctrl+C 结束。

画面覆盖主显示器，JPEG 每秒约 10 帧，长宽最大 1600 × 1000。支持点击、拖动、滚轮、英文字符和常用按键。对应系统需允许录屏，操作模式还需辅助功能权限。适合 macOS、Windows、Linux X11 的交互桌面；Wayland 受合成器权限限制。这版没有公网中继、声音和文件传输。

## 验证

在激活的环境中执行 `sh test.sh`。需要 Google Chrome。测试会检查错误连接码、跨站连接拒绝、主机拒绝、只读、独占、键鼠释放和断开，再用手机与桌面视口操作练习桌面。Linux 安装 Xvfb、xauth 和 Tk 后运行 `python verify_x11.py`，在独立虚拟屏幕中验证实际截屏和鼠标事件。

连接界面按 [React Bits AnimatedContent](https://github.com/DavidHDev/react-bits) 的入场交互精简实现，用 GSAP、Lenis 并响应减少动效偏好。见[许可](src/LICENSE.react-bits.txt)。
