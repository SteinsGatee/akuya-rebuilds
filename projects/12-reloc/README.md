# RouteCast · 让测试 App 沿着同一条路走

把带时间的 GPX 轨迹变成可重复的 GPS 信号。示例是一段虚构的十秒步行，先向东，停两秒，再转向北。测试导航提示、驻留判断和时间线都可以用它。

用 Swift 5.9 以上版本，从本目录运行以下命令。命令行和回环测试支持 macOS 与 Linux，App 库支持 iOS 16 以上。

```sh
swift run routecast examples/walk.gpx --rate 10
swift run routecast examples/walk.gpx --xcode > walk-xcode.gpx
sh test.sh
```

每帧有两行。一行 RMC 含经纬度、时间、节速和航向，一行 GGA 含高度和模拟质量标志。输出的时间始终取自轨迹。默认每秒一次，`--hz 5` 表示每秒采样五次，`--rate 10` 把十秒压缩到一秒。最后一个点总会发出。

## 接入你正在开发的 App

在 Xcode 里把本目录作为本地 Swift Package 加入，链接 RouteKit。在测试定位源中把 `fix.location` 传给原本处理 CLLocation 的代码。

```swift
import RouteKit
let route = try Route(gpx: Data(contentsOf: fileURL))
try await route.play(hz: 2, rate: 5) { fix in
    print(fix.location.coordinate, fix.speed)
}
```

也可在 Xcode 中选择生成的 `walk-xcode.gpx`，或先打开一个 iOS 模拟器后执行 `swift run routecast examples/walk.gpx --simulator`。正常结束会清除模拟位置。强制退出后可用 `xcrun simctl location booted clear` 恢复。

## 通过回环接口接收

先运行 `python3 examples/listen.py`，再在另一个终端运行以下命令。

```sh
swift run routecast examples/walk.gpx --udp 10240
swift run routecast examples/walk.gpx --rate 100 | swift run routecast --verify
```

每个 UDP 数据报带同一时刻的 RMC 和 GGA，以 CRLF 分隔。仅向 127.0.0.1 发送。GPX 支持 trkpt、wpt、rtept，所有点按文档顺序构成一条轨迹，时间必须严格递增。短距离分段插值会跨越 ±180° 经线，速度使用球面距离估计。

[参考项目 Reloc](https://github.com/Reukix/Reloc) 提供了位置测试的思路。这里用 Swift、标准 NMEA、Core Location 和 Xcode 模拟器重写回放路径，覆盖应用内测试与回环接收。未实现 iAP2 或 MFi 外设认证，也不修改真机系统定位。
