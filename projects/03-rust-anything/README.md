# Ferry · 逐模块迁移到 Rust

从五种语言提取一个整数函数，生成 Rust，拿原程序的实际输出作对照。复杂模块也能跳过生成步骤，用命令行录制和回放。灵感来自 [Rust Anything](https://github.com/erkamyaman/rust-anything)。本项目的解析器、代码生成和回放均为独立实现。

## 跑完一笔订单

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
