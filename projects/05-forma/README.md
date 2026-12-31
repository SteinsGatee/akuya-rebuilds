# Cutplane · 参数化零件和装配场景

用 JSON 描述零件，Rust 命令行或 MCP 服务负责建模、检查和渲染。下图是[六步做出的法兰](examples/hub.json)，可以在 GitHub [打开 STL 旋转查看](examples/hub.stl)。第二个例子是[带开槽和六边形孔的支架](examples/clip.json)。

| 法兰 | 支架 |
| --- | --- |
| ![带四个沉孔的法兰](examples/hub.png) | ![支架](examples/clip.png) |

## 浏览器里改一个法兰

[下载免安装包](https://github.com/SteinsGatee/akuya-rebuilds/raw/refs/heads/main/examples/try-it.zip)，解压后用 Chrome 打开 `05-Cutplane.html`。支持手机、键盘和减少动态效果，需 WebGL 2 和 WebAssembly。修改左侧数值后按回车。点「开圆孔」再点模型上的孔位，或按「加凸台」再选一个平面。保留最近 40 次成功编辑，几何检查失败时显示原因并保留上一版。

![零件工作台](examples/workbench.png)

[手机预览](examples/small.png) · 拖动旋转，双指或滚轮缩放。聚焦模型后用方向键、加减键和 Home 调整视角。右上角可导出 STL、OBJ、GLB、3MF、原配方或当前视角的 PNG。GLB 保留所选材质色，坐标以米为单位，Y 向上。3MF 写入基础颜色和毫米尺寸，Z 向上。浏览器版使用与 Rust 命令行相同的分层建模内核。只支持 JSON 表达的拉伸和布尔步骤，任意曲面和 STEP 请使用下方本机工作流。

源码开发需要 Node.js 24、Rust 稳定版。进入本目录执行以下命令。

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run dev
```

`cargo build --locked && npm run build && npm test` 会比较两个平台导出的 STL、OBJ 内容，测试 PNG 渲染，再用本机 Chrome 验证四种屏幕宽度。库入口为 [web/kernel.mjs](web/kernel.mjs) 的 `createKernel(wasmBytes)`。传入浏览器或 Node 读到的 WASM 字节后，用 `core.build(recipe, "stl")` 获得字节数组。用 `core.build(recipe, "glb", "#d18c27")` 或 `core.build(recipe, "3mf", "#d18c27")` 导出上色模型。两份样件都检查拓扑与颜色，法兰用独立阅读器回读后为 76 × 52 × 17 mm。界面使用 Three.js、GSAP、Lenis 和按 [React Bits CountUp](https://reactbits.dev/text-animations/count-up) 交互改写的数字显示，附[组件许可](web/LICENSE.react-bits.txt)。

## 先做一辆探测车

[![用 13 件零件装配的探测车](examples/rover.png)](examples/rover.glb)

[装配脚本](examples/rover.sculta) · [三维 GLB](examples/rover.glb) · [带孔法兰脚本](examples/seat.sculta) · [法兰 STEP](examples/seat.step) · [正投影图](examples/seat.svg)

在本目录使用 Python 3.12、支持 2024 edition 的稳定版 Rust。Rust 单独运行即可处理原有毫米 JSON、边界网格和 PNG。下面安装的 Open Cascade 扩展用于曲面、三维布尔、装配和格式转换。

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
cargo build --locked
target/debug/cutplane eval examples/rover.sculta --scene --out buggy.glb --render buggy.png
target/debug/cutplane eval examples/seat.sculta --out disc.step,disc.3mf --draw disc.svg
target/debug/cutplane inspect disc.step
target/debug/cutplane convert disc.step --out machining.stl
target/debug/cutplane lint examples/rover.sculta
```

默认只导出最后一个零件。加 `--scene` 导出所有未以下划线开头的零件，或用 `--part wheels` 只取车轮。输入、输出相对于当前工作目录，切换目录可用 `--root`。请给新文件名，输出遇到错误会撤销本次编辑。执行 `target/debug/cutplane spec` 查看支持的操作。

## 用管道脚本建模

```python
units("mm")
def drill(r=2) = cyl(r, 8)
plate = box(36, 24, 4, z0=0)
  | fillet(vertical, 3)
  | cut(drill(), at=[(x,0,2) for x in [-10,0,10]])
  | mat("steel", color=(0.25,0.52,0.73), metallic=0.7)
assert section_loops(plate,2) == 4
assert grounded(plate)
```

使用右手 Z 向上坐标系。脚本默认单位为米，支持 um、mm、cm、m、in、ft。先声明单位，再放置零件。尺寸报告统一以毫米为基准。使用宏、列表推导和断言组织零件，不会执行任意 Python 代码。`--dialect compact` 接受逐行命令，如 `new plate box 20 10 4`、`mov plate 0 0 2` 和 `bev plate vertical 1`。

- 曲面与草图包括圆柱、球、圆锥、圆环、空心管、齿轮、螺旋牙、管道、旋转体、放样、带孔拉伸、二维轮廓布尔和偏移。
- 可做并集、交集、差集，选顶边、竖边等倒圆角或斜角。支持壳体、镜像、阵列、旋转、非均匀缩放、放在另一件上、材质和 GLB 枢轴。
- 检查包括体积、面积、包围盒、亏格、拓扑、剖面环、连接性、间隙、相交、平移与旋转碰撞采样。`lint` 的薄件提示取包围盒最小尺寸，不能发现所有内部薄壁。
- STEP 用实体曲面。GLB/glTF 保留分件和材质，按米转换为 Y 向上。支持 STL、OBJ、PLY、OFF、3MF、DAE、AMF、X3D、WRL、USDA、USDZ、DXF、VOX。SVG 可导入封闭轮廓，用 `--extrude` 指定高度。导出 SVG 为正投影尺寸图，`--section` 可切剖面。VOX 使用体素网格坐标，不能保持毫米尺寸。FBX 与 BLEND 另需可在 PATH 找到的 Blender，后台转换且禁用自动脚本。
- 复杂格式仅覆盖本工具读写的静态网格及基础材质，未覆盖所有外部文件方言、骨骼、动画和纹理。`segs` 小于 32 的圆柱可建规则棱柱，普通解析曲面按几何精度剖分。以下局部操作只在本机脚本内核中可用。

## 在已有零件上改一个面

[![带内凹托盘和渐细弯臂的台灯](examples/lamplight.png)](examples/lamplight.glb)

[台灯脚本](examples/lamplight.sculta) 由 8 件零件组成。用 `target/debug/cutplane eval examples/lamplight.sculta --scene --out lamp.glb --render lamp.png` 重建。把 `twist=80` 改成 `twist=0`，对比灯臂沿导轨的方向。

```python
# 让台面升高半毫米，为原来的孔保留一毫米宽的边。
pad = box(10,8,2) | cut(cyl(1,4)) | inset(top,1,depth=0.5)
assert abs(volume(pad) - (160-2*pi+0.5*(48-4*pi))) < 0.00001
```

- `extrude(top,2)` 沿面法线增加 2，负数切入。`inset(top,1,-0.5)` 在面内留边后开浅槽，深度为零时只分割面。可选最外层平面 `top`、`bottom`、`front`、`back`、`left`、`right`、`sides`、`all`。紧凑语法对应 `ext`、`ins`。
- `smooth_add`、`smooth_cut`、`smooth_intersect` 用 Open Cascade 给新交线做固定半径圆角。两实体需要相交，圆角需要放得下。它与上游的距离场混合算法有差异。
- `nurbs` 支持次数和权重。`sweep` 让平面轮廓沿开放导轨移动，可指定末端缩放和总扭角。轮廓不能自交，弯道应留出截面空间。
- `subsurf(1)` 使用 Loop 细分，`subsurf(1,true)` 保持原面。`deform("twist",axis=z,angle=90,subdivs=2)` 先细分后扭转。还可弯折、渐缩、沿曲线变形或指定八角点晶格。这些操作将三角面缝合回实体，精度取决于细分数量。

[局部操作测试](test_modifiers.py) 包括带孔零件、六面正反向移位、圆顺接缝、圆弧控制点、空心截面和不能完成时的回退。

## 交给 Agent 或 Node

运行 `target/debug/cutplane studio --root .` 进入有状态的 MCP 标准输入输出会话。提供 `cad_eval`、`cad_parts`、`cad_lint`、`cad_convert`、`cad_render`、`cad_checkpoint`、`cad_restore`、`cad_undo` 等工具。`cad_eval` 接受 `{"code":"p = box(3,2,1)"}`，之后用 `cad_render` 获取图像。另有只接受内存脚本的本机服务 `target/debug/cutplane http`，向 `http://127.0.0.1:8055/model` POST 同一份 JSON。Node.js 用法如下。

```js
import { build } from './cutplane.mjs'
const { report, files } = await build('units("mm")\np = box(8,6,4)', ['glb','png'])
console.log(report.parts.p.volume, files.png.length)
```

Node 包装直接调用本机解释器，需保持虚拟环境已激活。独立客户端调用时，也可在环境中指定 `CUTPLANE_BIN` 指向构建出的可执行程序。用 `sh test.sh` 一起检查 Rust、脚本、HTTP、MCP、Node 和格式往返。

## 原有的纯 Rust 模式

```sh
cargo run --locked -- check examples/hub.json
cargo run --locked -- build examples/hub.json my-hub
```

`check` 直接给出尺寸、三角面数、体积和表面积。第二行在新目录里生成二进制 STL、OBJ、PNG 和 `measurements.json`。

## 怎样改形状

单位是毫米。按顺序处理 `features`。第一步用 `add` 放入实体，后面可用 `cut` 切去材料，或用 `intersect` 只保留交集。

```json
{
  "features": [
    {"op":"add","profile":{"kind":"box","size":[30,20],"radius":2},"z":[0,4]},
    {"op":"cut","profile":{"kind":"circle","radius":2},"at":[[-10,0],[10,0]],"z":[-1,5]}
  ]
}
```

- `z` 是底面和顶面的高度。圆角矩形以中心定位。圆形默认用 64 条边近似，`segments` 可设为 3 到 512。多边形用 `{"kind":"polygon","points":[[0,0],[8,0],[4,6]]}`。
- `rotate` 是围绕局部原点的逆时针角度，先旋转再按 `at` 平移。多组位置会合并，重叠部分只算一次。
- 引擎在 0.0001 mm 网格上运算。沿 Z 轴分层求平面布尔结果，只把相邻层之间外露的部分封面，再统一分割共线边。任意一条边没有正反各一个相邻面时拒绝导出。体积由三角面计算，圆孔精度随分段数变化。
- 这个 JSON 模式覆盖沿 Z 拉伸的多边形边界模型，适合支架、垫片等。曲面为分段近似，没有任意方向的曲面布尔和 STEP 内核。

## 纯 Rust MCP 服务

执行 `cargo build --release --locked`。把以下配置中的路径替换成生成的可执行文件，给 MCP 客户端设置一个可写的工作目录。

```json
{"mcpServers":{"cutplane":{"command":"/absolute/path/to/target/release/cutplane","args":["mcp"]}}}
```

工具 `build_part` 接受 `name` 与上面的 `features`。名称只能含字母、数字、横线和下划线。在工作目录下创建新文件夹，返回测量数据和图片。测试覆盖完整握手、工具枚举、调取、目录拒绝覆盖和导出文件读回。

[参考项目 forma，现名 Sculta](https://github.com/wrong-nebula/sculta)。二维布尔使用 [i_overlay](https://docs.rs/i_overlay/)，带孔帽面剖分使用 [earcutr](https://docs.rs/earcutr/)。分层实体算法、网格检查、文件输出、CPU 阴影光栅化和服务均在本项目中实现。
