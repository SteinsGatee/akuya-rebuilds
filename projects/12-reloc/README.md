# RouteCast · 让测试 App 沿着同一条路走

把带时间的 GPX 轨迹变成可重复的 GPS 信号。示例是一段虚构的十秒步行，先向东，停两秒，再转向北。测试导航提示、驻留判断和时间线都可以用它。

## 先在 iPhone 模拟器里试

用 Xcode 15 或更新版本打开 [App/RouteCast.xcodeproj](App/RouteCast.xcodeproj)，选择 **RouteCastDemo**，选一台 iOS 16 以上的模拟器，按 ⌘R。也可以选择 macOS 13 以上的 My Mac。项目直接链接本目录的 RouteKit。

1. 打开就是内置的 [walk.gpx](examples/walk.gpx)。点播放，白色箭头会沿着离线路线移动。空格键也能播放或暂停。
2. 拖到第 5 秒，方向会变成“停留”，速度为 0。拖到第 8 秒，标记指向北方，海拔为 4.5 米。两条 NMEA 报文随进度更新，可选中复制。
3. 选 0.5、1、2 或 5 倍速。倍速只影响播放时间，报文里的速度和时间取自原始轨迹。到终点后点重播，或用左侧按钮回到起点。
4. 点“导入 GPX”选择自己的文件，点“示例”可换回内置路线。所有位置都来自当前轨迹，App 离线绘制折线，无需定位权限。

要核对 iOS 模拟器构建，可在安装完整 Xcode 的 Mac 上从本目录执行以下命令。

```sh
xcodebuild -project App/RouteCast.xcodeproj -scheme RouteCastDemo \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

## 使用命令行

用 Swift 5.9 以上版本，从本目录运行以下命令。命令行和回环测试支持 macOS 与 Linux。在 macOS 上，`sh test.sh` 还会编译 SwiftUI 源码，检查拖动、停留、倍速、重播和跨日期变更线的绘图位置。

```sh
swift run routecast examples/walk.gpx --rate 10
swift run routecast examples/walk.gpx --xcode > walk-xcode.gpx
sh test.sh
```

每帧有两行。一行 RMC 含经纬度、时间、节速和航向，一行 GGA 含高度和模拟质量标志。输出的时间始终取自轨迹。默认每秒一次，`--hz 5` 表示每秒采样五次，`--rate 10` 把十秒压缩到一秒。最后一个点总会发出。

## 接入你正在开发的 App

在 Xcode 里把本目录作为本地 Swift Package 加入，链接 RouteKit。在测试定位源中把 `fix.location` 传给原本处理 CLLocation 的代码。需要像示例一样拖动到某一秒时，用 `try route.at(seconds)` 取当前帧，详见 [Playback.swift](App/Playback.swift)。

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
