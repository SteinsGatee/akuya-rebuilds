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

## 完成一次下载

示例服务保持运行。在刚才的 shop 空间执行 [发货单流程](examples/delivery.json)。

```sh
node cabinet.mjs run shop examples/delivery.json
```

这份流程用关联标签定位城市，按角色选择送达时段，等待保存提示，然后在第二个标签验证偏好，切回原标签下载 CSV。整页截图与发货单保存在 `~/.tab-cabinet/shop/exports/`。重复运行时，先修改配置中的两个文件名，防止旧文件被覆盖。

想看每一步可以用 `node cabinet.mjs watch shop examples/flow.json`，浏览器可见，终端在每个动作之前停下。回车执行下一步，输入 q 结束。人工操作改变页面后，请重新读取状态。已保存的操作序列只记录声明式步骤，不包含页面脚本、登录口令或浏览器存储。

## 并行空间

```sh
node cabinet.mjs new east http://127.0.0.1:4319
node cabinet.mjs new west http://127.0.0.1:4319
node cabinet.mjs parallel examples/parallel.json
```

[并行示例](examples/parallel.json) 在同一网站同时保存南京和成都，分别返回各自的结果。每个任务用一个独立空间。任意任务失败时其他空间仍能完成，退出码为 1。

## 浏览器工具

| 操作 | 输入和用途 |
| --- | --- |
| `open`、`tabs`、`activate`、`close` | 用 `url` 打开新标签，列出标签，按 `tab` 切换或关闭 |
| `navigate`、`back`、`forward`、`reload` | 在当前标签访问指定地址、后退、前进或刷新 |
| `snapshot` | 读取主文档和获准访问的嵌套 iframe，返回 `frames`、正文与控件 |
| `locate` | 按 `tab` 和 `by` 精确找一个交互控件，返回 `ref` |
| `click`、`dblclick`、`hover` | 按 `tab` 和 `ref` 点击、双击、悬停 |
| `check`、`uncheck`、`fill`、`select`、`press` | 勾选、取消、填写 `text`、选择 `label` 或按 `key` |
| `scroll` | 按 `pixels` 滚动，正值向下，返回位置和快照 |
| `wait`、`wait_for`、`wait_url` | 等待主页面文字、定位条件或来源与路径，网址忽略查询与片段 |
| `screenshot`、`capture` | 直接返回 PNG 或通过 `filename` 保存截图，`fullPage: true` 捕获整页 |
| `download` | 指定 `ref` 与 `filename`，监听真实下载事件，保存到空间导出目录 |
| `run_steps` | 通过 MCP 顺序执行最多 50 个结构化 `steps`，返回最后一步，遇错停止 |

示例定位条件为 `{"role":"button","name":"确认","frame":"f2"}`。还可单独使用 `label`、`placeholder`、`text` 或 `testId`，缺省位置为主文档。匹配多项时明确指定从零开始的 `index`。`wait_for` 默认等待可见，也支持 `hidden`、`attached`、`detached`。等待组件与网址可指定 `timeoutMs`，默认 8 秒，最多 60 秒。

每次快照会更新本标签的控件引用，最多返回 100 个可见控件和 6000 字正文。更长的页面可用 `locate` 单独查找控件。JSON 步骤中可用 `target` 传可见名称或上述定位条件，`as` 为新标签命名，后续在 `tab` 中使用。未指定标签时沿用上个活动标签。

## 数据范围

- 新空间保存在 `~/.tab-cabinet/<空间名>/`。只使用这里的专用目录，留存范围由网站本身的登录时效决定。关闭进程后可以删除整个对应目录以清除本地资料。请把空间目录当作已登录设备保管。
- 后台进程通过 [Playwright](https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context) 管理浏览器。限制常规请求和 WebSocket 的来源，禁用 Service Worker，按站点核对每次操作。它面向已知可信的站点，这些限制不提供系统级网络隔离。
- 工具不提供任意脚本、浏览器存储读取和文件上传接口。常见密码、验证码、文件输入框不分配引用，截图遮挡输入框和尚未获准访问的内嵌网页。页面正文和图片仍可能包含私有资料。只连接可信客户端，避免保存不必要的输出。点击和回车可以真实提交表单。
- `sh test.sh` 在临时空间里用本地站点实测会话重启、空间隔离、控件失效、截图和 [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 调用。


## 本轮对照和验证

对照 [2026-12-24 的上游介绍](https://github.com/citrolabs/ego-lite/blob/98d33c9de9d3a3d5dcfe1fe9cea64c8cf0feb29f/README.md)，本轮加入并行空间、可见逐步确认、嵌套页面快照、定位、导航、下载、全页截图与批量 MCP 操作。使用 [Playwright 的页面框架](https://playwright.dev/docs/frames) 和 [下载事件](https://playwright.dev/docs/downloads)。运行 `sh test.sh` 会在独立临时主目录测试两个同时运行的浏览器、两层 iframe、文件实际内容、拒绝越界文件名、遮挡和禁用字段，以及原有的重启持久化。真实登录需要用户在专用窗口手动完成。这里基于已安装的 Chrome，没有定制浏览器内核、普通浏览器的私人会话导入或人机验证绕过功能。

## 直接从 JavaScript 调用

在本机示例站已启动、`shop` 空间已授权的前提下，运行 `node examples/receipt.mjs`。这个[完整脚本](examples/receipt.mjs)用真实函数依次填表、提交、在另一个标签核对已保存的值，最后保存 CSV 和整页 PNG。

```js
import { withSpace } from './api.mjs';

const confirmation = await withSpace('shop', async browser => {
  const page = await browser.open('http://127.0.0.1:4319/');
  await page.fill({ label: '收货城市' }, '杭州');
  await page.select({ role: 'combobox', name: '送达时段' }, '下午');
  await page.click({ role: 'button', name: '记住偏好' });
  return (await page.waitFor({ text: '杭州 · 下午' })).text;
});
console.log(confirmation);
```

[api.mjs](api.mjs) 只接收本地可信程序传入的函数。`browser.tabs()` 列出当前标签，`browser.tab(id)` 取回已有页面，`browser.run(steps)` 可复用声明式流程。`page.read()` 返回含子页面的快照。每次操作都重新定位目标，`page.screenshot()` 返回 PNG 字节，`page.capture(filename, true)` 保存全页截图。任务成功或异常退出后都会关闭专用浏览器。接口仅提供上述已声明的操作，不向 MCP 开放任意 JS 字符串执行。仍需在独立空间的可见窗口里手动登录。`sh test.sh` 还会验证函数式入口的跨标签保留、越界访问拒绝、异常清理和后续重新打开。
