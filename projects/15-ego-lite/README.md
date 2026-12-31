# Tab Cabinet · 给 Agent 单独一扇浏览器

用真实 Chrome 为每项工作开一个可保存登录状态的空间。用户在独立窗口登录，Agent 通过命令行或 MCP 在后台操作。切换任务时使用不同的空间名，避免混用账户。灵感来自 [ego-lite](https://github.com/citrolabs/ego-lite)，这里实现了独立资料目录、可读控件引用和标准输入输出协议。

## 两分钟试用

需要 Node.js 24 和已安装的 Google Chrome。在本目录运行。

```sh
npm ci
node examples/shop.mjs
```

另开终端进入同一目录，执行这些命令。`new` 只需执行一次。

```sh
node cabinet.mjs new shop http://127.0.0.1:4319
node cabinet.mjs run shop examples/flow.json
node cabinet.mjs run shop examples/flow.json
```

第一次读到“暂无偏好”，按名称填写城市、选中“下午”、点击保存。第二次打开就能读到“杭州 · 下午”。[示例步骤](examples/flow.json) 也可以替换成自己的流程。每行输出一份 JSON。`target` 只匹配上一页状态里名称唯一的可操作控件。按 Ctrl+C 停止本地示例站。

## 换成自己的站点

```sh
node cabinet.mjs new work https://example.com
node cabinet.mjs login work https://example.com
```

把站点换成自己获准使用的地址。`new` 后可写多个来源，包含协议和必要的端口。若网站依赖独立的静态资源或 API 域名，也要逐一列出。`login` 打开可见窗口，手动完成登录后回到终端按回车。登录窗口由用户控制，可跟随身份提供商的跳转。自动化时使用新的后台标签，只允许配置的来源。每个空间同一时刻只开一个进程。

## 接到 Agent

使用标准输入输出模式，配置中换成脚本的绝对路径。

```json
{
  "mcpServers": {
    "cabinet": {
      "command": "node",
      "args": ["/absolute/path/to/cabinet.mjs", "mcp", "work"]
    }
  }
}
```

| 工具 | 输入 | 作用 |
| --- | --- | --- |
| `open` | `url` | 打开新标签，返回 `tab`、正文和控件 |
| `tabs` | 无 | 列出标签，隐藏未授权页面的内容 |
| `snapshot` | `tab` | 刷新控件和引用 |
| `click`、`fill` | `tab`、`ref`，填写另传 `text` | 操作指定控件 |
| `select`、`press` | `tab`、`ref` 和 `label` 或 `key` | 选择可见选项或按键 |
| `wait` | `tab`、`text` | 等待文字出现，最多八秒 |
| `screenshot` | `tab` | 返回当前视口 PNG |
| `back`、`close` | `tab` | 返回或关页 |

`open` 和大多数操作直接返回新快照。每次更新后使用新的 `ref`。工具仅返回主文档最多 100 个可见控件和 6000 字正文，延迟加载的结果用 `wait` 等待。

## 数据范围

- 新空间保存在 `~/.tab-cabinet/<空间名>/`。只使用这里的专用目录，留存范围由网站本身的登录时效决定。关闭进程后可以删除整个对应目录以清除本地资料。请把空间目录当作已登录设备保管。
- 后台进程通过 [Playwright](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context) 管理浏览器。限制常规请求和 WebSocket 的来源，禁用 Service Worker，按站点核对每次操作。它面向已知可信的站点，这些限制不提供系统级网络隔离。
- 工具不提供任意脚本、浏览器存储读取和文件上传接口。常见密码、验证码、文件输入框不分配引用，截图遮挡输入框和内嵌网页。页面正文和图片仍可能包含私有资料。只连接可信客户端，避免保存不必要的输出。点击和回车可以真实提交表单。
- `sh test.sh` 在临时空间里用本地站点实测会话重启、空间隔离、控件失效、截图和 [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 调用。
