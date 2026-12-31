# Ferry · 逐模块迁移到 Rust

把有类型标注的 Python 业务模块编译成 Rust 动态库，让现有调用方逐个切换，发现差异可以切回。另有十二种语言的整数函数移植和任意命令行程序的回放。灵感来自 [Rust Anything](https://github.com/erkamyaman/rust-anything)。本项目的解析器、代码生成和回放均为独立实现。

## 直接验收两套标准库

需要 CPython 3.11+、Go、Rust stable 和 Cargo。首次构建下载锁定的 Rust 依赖。在本目录执行以下命令。

```sh
python3 ferry.py record examples/stdlib/contracts.toml
python3 ferry.py gate examples/stdlib/contracts.toml
python3 ferry.py report examples/stdlib/contracts.toml
```

| 实际调用的原库 | 录制样本 | 追加样本 | 本轮通过 | 比较方式 |
| --- | ---: | ---: | ---: | --- |
| [CPython colorsys](https://docs.python.org/3.12/library/colorsys.html) 的 6 个函数 | 8,010 | 1,542 | 9,552 | 逐个分量绝对误差不超过 1e-12，实测最大约 2.83e-14 |
| [Go path](https://pkg.go.dev/path) 的 8 个函数 | 13,243 | 2,056 | 15,299 | 字符串、布尔值、分割结果和模式错误逐项精确相同 |

[颜色转换](examples/stdlib/colors.rs)和[斜杠路径处理](examples/stdlib/paths.rs)是独立手写的 Rust 候选。Ferry 组装现有 C ABI、编译动态库并对照结果。[Python 入口](examples/stdlib/colors.py)和[Go 入口](examples/stdlib/paths.go)直接调用本机标准库，仓库不附带标准库源码或录好的答案。

- [样本生成器](examples/stdlib/samples.py) 覆盖灰阶、色相边界及相邻浮点数、有正负色度的 YIQ、根路径、连续分隔符、中文、多字节字符、转义和非法模式。每个函数另有 257 条固定种子的独立输入。Go 的 `Match("*??", "京")` 是回归样例之一。星号尝试按字节移动，后面的问号从当前偏移解码，按完整字符切分会得到不同结果。
- `record` 将真实调用结果放在 `examples/stdlib/.ferry/<名称>/baseline.json`。`check` 只重放已录制输入，`drift` 检查原库是否变化。`gate` 重新运行原库并验证追加输入。加 `--only path` 或 `--only colorsys` 可以只跑一套。
- `report` 显示逐函数计数和首条差异。所有差异放在同目录的 `last.json`，包含输入、预期、实际及出错字段路径。缺行、乱序、重复样本或未覆盖声明的函数都会使检查失败。`python3 -m unittest -v test_contracts` 还会在临时副本中故意改坏颜色系数，检查能否定位偏差并在还原后再次通过。

[合约示例](examples/stdlib/contracts.toml) 可改成其他可信项目的命令。samples 和 probes 每行输出 `{"function":"函数名","args":[]}`。Ferry 给每行增加从 0 开始的 `i`，通过标准输入交给 reference。原程序按原序逐行返回 `{"i":0,"value":结果}`。candidate 提供 Rust 的 `call(name, args)`。这套验证覆盖上述输入域，不代表其他数值范围、非 UTF-8 字节路径或整个应用均等价。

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

## 迁移前先跑真实调用方

在刚才的 `trial-shop` 上执行。`profile` 只需要已有的 Python 项目，首次运行可在生成 Rust 前进行。`worth-it` 会先执行完整性检查，再在两个独立的临时副本里交错启动两个版本。不会改变原工程的切换状态。

```sh
python3 ferry.py profile trial-shop/ferry.toml --only checkout
python3 ferry.py worth-it trial-shop/ferry.toml --only checkout
python3 ferry.py bench trial-shop/ferry.toml --only checkout
python3 ferry.py report trial-shop/ferry.toml --only checkout
```

[示例工作负载](examples/shop/workload.py) 处理 2,000 笔订单，调用标签归一化、结算、均值和物流规则。把自己项目的 Python 入口及参数写进 [配置](examples/shop/ferry.toml) 的 `[workload]`。需要它能在项目副本中运行，且每次输出稳定。不要让它接触生产数据，复制目录不会隔离外部资源。

- `profile` 给出调用热点、函数自身时间、含子调用的时间和选中模块的占比。若 A 调用 B，两个函数同时入选，嵌套部分只计一次。当前采集器面向 Python 主线程，模型估计会受采集开销影响。
- `worth-it` 启动两组各五次独立进程，计入加载和跨语言转换。退出状态、标准输出、错误流有差异时拒绝给出切换建议。表格和原始计时分别写到 `.ferry/checkout/REPORT.md` 与 `workload.json`。未覆盖的副作用须另行检查。
- 若目标占比为 p，只消除这一部分执行时间的理想加速上限是 `1 / (1 - p)`。例如占 50%，最多加速到 2 倍。`runs_per_day`、`worker_hour_cost` 和 `port_cost` 都是本地估算输入，示例采用假设值。报告分别给出理论时间与成本节省上限、实测净节省和按实测收益计算的回本次数。两组计时重叠时先增加工作量再判断。
- `bench` 另测 1、4、16、64 个输入的平均单项开销，分别比较 Python、Rust 逐次调用和批量调用。`enable` 后可用 `receipts.code.batch([["paper_1"],["paper_2"]])` 一次穿过语言边界，输入为位置参数行。任意一行出错时整批抛出首个异常。

## 五种基础语言的整数函数

需要 Python 3.11 以上和 `rustc`。运行这组例子还需要 Node.js 24、Go 和 `cc`。无 Python 包依赖。以下命令在本项目目录执行。只录制和回放可信的本地程序，它们会以当前用户的权限真实运行。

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

## 再用七种源语言做三路对照

[第二组清单](examples/languages/ports.toml) 覆盖下表。运行 `python3 verify_languages.py` 会要求全部七种运行时，任意工具缺失都会报错。若只调试其中一种，可运行 `python3 verify_languages.py swift` 或给出多个语言标识。

| 语言标识 | 需要的命令 | 示例支持的输入 |
| --- | --- | --- |
| ruby | ruby | [普通方法](examples/languages/boxes.rb)，提前返回、隐式尾表达式、负数整除和取余 |
| java | javac、java | [静态方法](examples/languages/Allowance.java)，包和类、long、final、Math |
| csharp | dotnet SDK 或 pwsh 的 Add-Type | [静态方法](examples/languages/Pack.cs)，块与表达式体、Math |
| php | php 8 | [函数](examples/languages/bonus.php)，整型标注、三元式、intdiv |
| kotlin | kotlinc、java | [顶层函数](examples/languages/Deduction.kt)，val、表达式体和 if 表达式 |
| powershell | pwsh | [函数](examples/languages/Credit.ps1)，param、比较与布尔操作、带短横线的名称 |
| swift | swiftc | [全局函数](examples/languages/Pick.swift)，外部参数名、guard 和局部常量 |

每种先跑 5 个场景，再跑 49 组边界组合。原程序通过本语言的工具执行，Rust 分别编译成命令行程序和具有 C ABI 的动态库，对照三个结果，共 378 组。也可分步运行 `python3 ferry.py record examples/languages/ports.toml --only ruby` 和 `python3 ferry.py check examples/languages/ports.toml --only ruby`。

### 让其他程序实际调用移植函数

```sh
python3 ferry.py bind examples/languages/Pick.swift pick pick-lib
cc -std=c11 -Ipick-lib examples/languages/use_binding.c -Lpick-lib -lferry -Wl,-rpath,"$PWD/pick-lib" -o pick-lib/caller
(cd pick-lib && ./caller)
```

[C 调用方](examples/languages/use_binding.c) 会打印 3，即 13 件物品按每盒 6 件装，需要 3 盒。`bind` 生成可编辑的 port.rs、ferry.h、动态库和 binding.json。每个函数接受 i64 参数数组、长度和输出指针，状态 0 表示成功，1 表示参数无效，2 表示整数运算失败。PowerShell 名称中的连字符转为下划线。完整脚本、依赖外部状态的类和未覆盖的语法请用下方命令回放。自动改接与回滚目前只面向带标注的 Python 单元。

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

自动生成面向单文件、无外部依赖、无副作用的整数函数。Python 用标准 AST，其余语言用各自签名提取和共享表达式解析器。支持局部变量、提前返回、条件分支、整数运算、常见比较和部分数学函数。Python 的 `//` 和 `%` 保留了负数语义，JS 和 TS 只处理普通 `function`，Go 使用 `int` 或 `int64`，C 使用常见有符号整数。函数样本按参数顺序写成二维数组。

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

按 [2026-12-31 的上游说明](https://github.com/erkamyaman/rust-anything/blob/288cd5c2c8cfd3a8fd5883c06e43d41e0bf09e4e/README.md) 补了工程桥接、录制、原实现变化检查、额外输入对照、双跑、切换回滚和计时。`sh test.sh` 会实际编译两个动态库，跑 15 个业务样本和 38 个新输入，验证两个模块分别启停、回滚后原文件逐字节一致、错误候选被拒绝和旧代码变化被发现。另测五种基础语言、七种新增语法的 Rust 编译及动态库调用、C 调用方、负载采样、批处理与投入估算。新增七门语言的原运行时验证由 `python3 verify_languages.py` 单独完成。完整应用的 HTTP 录制代理、系统级沙箱和自动调用模型不在这套实现里。
