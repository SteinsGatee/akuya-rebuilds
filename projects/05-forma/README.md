# Cutplane · 无头零件建模

用 JSON 描述零件，Rust 命令行或 MCP 服务负责建模、检查和渲染。下图是[六步做出的法兰](examples/hub.json)，可以在 GitHub [打开 STL 旋转查看](examples/hub.stl)。第二个例子是[带十字槽和六边形孔的支架](examples/clip.json)。

| 法兰 | 支架 |
| --- | --- |
| ![带四个沉孔的法兰](examples/hub.png) | ![支架](examples/clip.png) |

## 先建一个零件

安装近期稳定版 Rust（支持 2024 edition）和 Python 3。在本目录执行以下命令。

```sh
cargo run --locked -- check examples/hub.json
cargo run --locked -- build examples/hub.json my-hub
sh test.sh
```

`check` 直接给出尺寸、三角面数、体积和表面积。第二行在新目录里生成二进制 STL、OBJ、PNG 预览和 `measurements.json`。如果目录已存在，请换个新名字。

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
- 这套实现覆盖沿 Z 拉伸的多边形边界模型，适合支架、垫片等。曲面为分段近似，没有任意方向的曲面布尔和 STEP 内核。

## 交给 Agent

执行 `cargo build --release --locked`。把以下配置中的路径替换成生成的可执行文件，给 MCP 客户端设置一个可写的工作目录。

```json
{"mcpServers":{"cutplane":{"command":"/absolute/path/to/target/release/cutplane","args":["mcp"]}}}
```

工具 `build_part` 接受 `name` 与上面的 `features`。名称只能含字母、数字、横线和下划线。在工作目录下创建新文件夹，返回测量数据和图片。测试覆盖完整握手、工具枚举、调取、目录拒绝覆盖和导出文件读回。

[参考项目 forma，现名 Sculta](https://github.com/wrong-nebula/sculta)。二维布尔使用 [i_overlay](https://docs.rs/i_overlay/)，带孔帽面剖分使用 [earcutr](https://docs.rs/earcutr/)。分层实体算法、网格检查、文件输出、CPU 阴影光栅化和服务均在本项目中实现。
