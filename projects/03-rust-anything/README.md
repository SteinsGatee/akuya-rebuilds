# Ferry · 逐模块迁移到 Rust

把有类型标注的 Python 业务模块编译成 Rust 动态库，让现有调用方逐个切换，发现差异可以切回。另有五种语言的整数函数移植和任意命令行程序的回放。灵感来自 [Rust Anything](https://github.com/erkamyaman/rust-anything)。本项目的解析器、代码生成和回放均为独立实现。

## 先切换一家小店的结账模块

准备 Python 3.11+ 和带 Cargo、rustfmt 的 Rust stable。首次编译会下载 [锁定的依赖](bridge/Cargo.lock)。下面的命令只改动新复制的练习目录。请只对可信代码运行，录制和比较会真实执行它。

```sh
cp -R examples/shop trial-shop
python3 trial-shop/app.py
python3 ferry.py bridge trial-shop/ferry.toml
python3 ferry.py record trial-shop/ferry.toml
python3 ferry.py gate trial-shop/ferry.toml
python3 ferry.py shadow trial-shop/ferry.toml --only checkout
python3 trial-shop/app.py
python3 ferry.py enable trial-shop/ferry.toml --only checkout
python3 trial-shop/app.py
python3 ferry.py status trial-shop/ferry.toml
python3 ferry.py disable trial-shop/ferry.toml --only checkout
```

[小店配置](examples/shop/ferry.toml) 包含两个模块、六个函数。程序会处理商品标签、嵌套订单、均值、国内外路线和姓名。第一次 `shadow` 仍返回原函数的结果，同时用 Rust 计算，在 `rust/checkout/runtime/shadow.jsonl` 记录函数名和是否一致。切换后重新启动 Python 程序，`receipts` 的四个导出函数实际通过 ctypes 调用 Rust，`addresses` 仍由 Python 处理。

- `bridge` 生成每个模块独立的 Cargo 工程，编辑 `rust/<单元名>/src/port.rs` 就能改写具体函数。已有工程不会被覆盖。`build` 可单独编译。
- `record` 用每行一个对象的 [JSONL 样本](examples/shop/checkout.jsonl) 记录返回值、异常类型、异常消息和 Python 标准输出与错误流。传入原有的 `args` 数组或 `kwargs` 对象，默认参数由原函数签名补齐。
- `check` 复跑原实现并对照 Rust。`drift` 单独查原实现和基准的变化。`gate` 和 `fuzz` 还会改变输入，检查空字符串、负数、Unicode、重复和反序列表等额外情形。检查失败返回非零状态，`enable` 与 `shadow` 会在写入前重新过一遍检查。
- `bench` 测量同一组用例，分别给出 Python 及含 JSON 桥接开销的 Rust 每次调用中位耗时。小函数可能更慢。`report` 显示最近的对照报告，`log` 显示该单元的操作历史。
- 切换只在原模块末尾增加有标记的绑定代码，原函数保留。`disable` 移除这段绑定，其他编辑保留。加载模块的进程都要重启。启用期间请保留对应的 `rust/<单元名>/runtime`。工程用 `.ferry/` 保存基准和构建产物，样本可能含业务内容。

适用范围为带标注的同步纯函数。支持 `int`、`float`、`bool`、`str`、`list[T]` 和 `dict[str, T]`，包括嵌套、部分列表推导式、循环、字符串操作、条件和显式异常。Python 大整数、动态对象、原地修改、外部副作用和字典顺序没有完整映射。请先在项目副本里验证边界样本。Rust 与 Python 的默认浮点或 Unicode 行为差异会显示在比较中。

## 五语言整数函数

需要 Python 3.11 以上和 `rustc`。运行全部例子还需要 Node.js 24、Go 和 `cc`。无 Python 包依赖。以下命令在本项目目录执行。只录制和回放可信的本地程序，它们会以当前用户的权限真实运行。

```sh
python3 ferry.py scan examples
python3 ferry.py record examples/trip.toml
python3 ferry.py check examples/trip.toml
python3 ferry.py status examples/trip.toml
sh test.sh
```

| 模块 | 原实现 | 生成结果 | 样本 |
| --- | --- | --- | --- |
| 应付金额 | [Python](examples/price.py) | [Rust](examples/price.rs) | 折扣越界、空购物车、分位取整 |
| 积分 | [TypeScript](examples/credit.ts) | [Rust](examples/credit.rs) | 等级边界、负消费 |
| 装箱 | [Go](examples/batch.go) | [Rust](examples/batch.rs) | 整除、多一箱、空容量 |
| 余件 | [C](examples/pack.c) | [Rust](examples/pack.rs) | 负余数、零容量 |
| 运费 | [JavaScript](examples/freight.js) | [Rust](examples/freight.rs) | 首重、不同区域 |

## 只迁移一个函数

```sh
mkdir trial
cp examples/price.py examples/trip.toml trial/
python3 ferry.py record trial/trip.toml --only order
python3 ferry.py port trial/price.py total trial/price.rs
python3 ferry.py check trial/trip.toml --only order
```

`port` 拒绝覆盖已有文件。`check` 会按 [配置](examples/trip.toml) 相对位置找到新生成的 `trial/price.rs`。把最后的折扣分母 `100_i64` 改为 `10_i64`，再执行最后一行。回放会指出输入 `[1200, 2, 30]` 的预期结果是 1680，实际得到 16800，并返回退出码 1。

测试除了 20 个样本，还会把 −3、0、1、3 和 101 逐一代入五个函数的每个参数，编译和对照 225 组边界组合。

`.ferry/` 下每个模块各有一份基准和上一次检查记录。`record` 会更新选中模块的基准，`check` 只执行候选版本，变更用例后需要重新录制。`status` 显示的是上次执行结果。输入与输出可能包含私有数据，默认忽略此目录。

## 支持哪些源代码

自动生成面向单文件、无外部依赖、无副作用的整数函数。Python 用标准 AST，另四种语言用小型表达式解析器。支持局部变量、提前返回、条件分支、整数运算、常见比较和部分数学函数。Python 的 `//` 和 `%` 保留了负数语义，JS 和 TS 只处理普通 `function`，Go 使用 `int` 或 `int64`，C 使用常见有符号整数。函数样本按参数顺序写成二维数组。

Rust 使用 `i64`。原语言的位宽、浮点舍入、溢出和隐式类型转换不会自动复刻。样本应位于两边都能表达的范围内。函数不能带 `main` 或额外标准输出。扫描会列出能识别的函数，字符串、异步、宏、循环、复杂对象或外部调用适合手写迁移并用下方的命令模式验证。通过样本只代表这些输入一致。

## 回放任意 CLI

把下面的内容保存为 `cli.toml`。先编译自己的 Rust 程序。两个命令的工作目录都是配置文件所在目录，数组参数直接传给程序，不经 shell。脚本比较文本标准输出、标准错误和退出码。单次运行限时 10 秒。

```toml
[[modules]]
name = "invoice-cli"
command = ["python3", "legacy.py"]
candidate = ["./invoice"]
scenarios = [
  { args = ["--currency", "CNY"], stdin = "520\n" },
  { args = ["--currency", "CNY"], stdin = "-1\n" }
]
```

运行 `python3 ferry.py record cli.toml`，然后 `python3 ferry.py check cli.toml`。测试里有一个会真实编译 Rust 的命令模式样例，覆盖退出码与错误信息变化。

## 对照原版与验证

按 [2026-12-31 的上游说明](https://github.com/erkamyaman/rust-anything/blob/288cd5c2c8cfd3a8fd5883c06e43d41e0bf09e4e/README.md) 补了工程桥接、录制、原实现变化检查、额外输入对照、双跑、切换回滚和计时。`sh test.sh` 会实际编译两个动态库，跑 15 个业务样本和 38 个新输入，验证两个模块分别启停、回滚后原文件逐字节一致、错误候选被拒绝和旧代码变化被发现。还保留了上面的五语言回放。完整应用的 HTTP 录制代理、更多语言的原生绑定、系统级沙箱和自动调用模型不在这套实现里。
