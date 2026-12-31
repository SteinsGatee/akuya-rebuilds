# RouteCast · 让测试 App 沿着同一条路走

选一个位置、手绘一条路，或导入 GPX。你可以在 App 里调速、折返、暂停，也能让自己的测试代码接收同一组 NMEA 报文。测试流与设备的真实定位分开，报文保留模拟标记。

## 先试一圈

在安装了 Apple 命令行开发工具的 Mac 上，从本目录运行。

```sh
sh build-mac.sh
open .build/RouteCastDemo.app
```

这个脚本编译并为本机构建做临时签名。要在 iPhone 或 iPad 模拟器运行，用 Xcode 26 或更新版本打开 [RouteCast.xcodeproj](App/RouteCast.xcodeproj)，选择 **RouteCastDemo** 和一个 iOS 16 以上的模拟器，按 ⌘R。macOS 最低版本为 13。

1. 在「规划」里点「载入江边示例路线」，或导入 [四边路线](examples/park.gpx)。
2. 选择「跑步」和「闭环」，把起跑位置拖到 25%，目标圈数填 1。点「开始测试」。橙色标记代表模拟位置。
3. 调速后看配速和里程变化。暂停再继续时，暂停期间不会增加里程。到达闭合点便停止。
4. 在「实测」里看 RMC 和 GGA。点「核对一组报文」，填入最新一组，再点「校验与还原」。也可导出按测试时钟采样的 GPX 和 NMEA。

### 三种操作

| 方式 | 怎么用 |
| --- | --- |
| 定点 | 点地图、选搜索结果，或点「坐标」输入 `纬度,经度,海拔`。坐标使用 WGS-84，海拔单位为米，可省略。运行中可更新位置。 |
| 路线 | 依次点选起点、途经点和终点，用「沿路规划」分段连接。拖动编号标记调整途经点，或展开列表排序、编辑海拔、删除。开启「手绘」后拖出轨迹，终点离起点 12 米内会闭合。 |
| 摇杆 | 先选位置，再向任意方向拖动圆盘。偏移量控制速度比例。勾选「巡航」后松手继续沿上一个方向行进，关闭后停止。跟随模式会让标记保持在地图中心。 |

步行、跑步、骑行和驾车分别提供 1.4、3、5.5、13.9 m/s 的初始速度，滑杆可随时调整。单次路线到终点停止。折返按往返一次计一圈，闭环会把末尾接回起点。中段起跑后第一次穿过起点算完成第一圈。目标公里数从实际出发处计算，里程和圈数任一先达到就停止。可选「转弯减速」和「每 100 米停 3 秒」测试转向与等待。切换到后台会暂停。

[MapKit 地点联想](https://developer.apple.com/documentation/mapkit/mklocalsearchcompleter)、[沿路规划](https://developer.apple.com/documentation/mapkit/mkdirections)、逆向查址和街道、卫星、混合底图依赖 Apple 地图服务及当地覆盖。规划时按顺序请求各段，跑步使用步行路线。规划失败保留原有点位，可自己决定是否直线连接。道路海拔按相邻输入点插值。没有网络也能用手填坐标、内置路线和离线回放。

## 收藏、备份和快捷操作

在规划页点书签，填写名称、分组和备注。收藏页支持搜索、按组筛选、载入编辑和另存。点「合并备份」试读 [两个虚构收藏](examples/library.json)。同一 ID 或同名同坐标的记录保留现有版本。重复导入不会新增副本。编辑路线后再次点保存可更新原有收藏。备份包含位置、名称、分组和备注，请保管好导出的 JSON。

项目注册了四个 [App Shortcuts](https://developer.apple.com/documentation/appintents/appshortcutsprovider)，包括开始或继续、按坐标定点、运行收藏、停止。通过 Xcode 完整构建后，可在系统快捷指令里搜索 RouteCast。App 也接受以下 URL，所有动作只作用于 RouteCast 的测试流。

```text
routecast://start?lat=31.24&lon=121.49&alt=4
routecast://route?point=31.24,121.49&point=31.24,121.491&point=31.241,121.491
routecast://favorite?id=CF36080B-63CC-4DCF-AB36-302ED1A88B1D
routecast://pause
routecast://start
routecast://stop
```

## 精确回放原始时间

「原速回放」页保留离线折线图和时间轴。[walk.gpx](examples/walk.gpx) 先向东走四秒，停两秒，再向北走四秒。拖到第 5 秒速度是 0，拖到第 8 秒箭头向北、海拔 4.5 米。空格可暂停或继续。0.5、1、2、5 倍速只影响播放时间，报文沿用原始时刻。

「规划」按距离和目标速度重新计时。导入支持 [GPX 1.0/1.1](https://www.topografix.com/GPX/1/1/) 的 trkpt、wpt 和 rtept，按文档顺序连为一段。坐标可以全部带严格递增的时标，或全部不带时标。规划页导出根据当前几何和速度生成时间，实测页导出实际走过的采样点。要保留原始停留时间请使用原速回放。

## 命令行与回环

CLI 和 RouteKit 需要 Swift 5.9 以上。输入速度为米每秒，起跑比例取 0 到小于 1，距离为米，航向按正北顺时针计度数。

```sh
swift run routecast examples/walk.gpx --rate 10
swift run routecast examples/park.gpx --speed 3 --loop 2 --turns --stops 100 --gpx > loops.gpx
swift run routecast examples/park.gpx --speed 4 --return 1 --start 0.25 --distance 180 --xcode > walk-xcode.gpx
swift run routecast --point 31.24,121.49,4 --seconds 5 --rate 100
swift run routecast --point 0,0,4 --heading 90 --speed 5 --seconds 3 --rate 100 > east.nmea
swift run routecast --decode < east.nmea > east.gpx
swift run routecast --verify < east.nmea
```

默认每秒一帧，`--hz 5` 改为每秒五帧。`--rate 10` 把十秒压缩到一秒，最后一帧仍会送达。`--gpx` 输出普通轨迹，`--xcode` 输出可导入 Xcode 的航点。`--verify` 检查每行校验和。`--decode` 还会核对同组 RMC 和 GGA 的模拟标记、时刻和经纬度。两位年份按 1970–2069 解释。

先运行 `python3 examples/listen.py`。另开终端执行 `swift run routecast examples/walk.gpx --udp 10240`，或在实测面板填入端口并打开 UDP。每个数据报只发往 127.0.0.1，包含同一时刻的两条报文。iPhone 真机的回环地址代表手机自身。

## 接入自己的测试代码

在 Xcode 把本目录加为本地 Swift Package，链接 RouteKit。用 `fix.location` 向 App 自己的测试定位源提供 CLLocation。

```swift
import RouteKit

var options = TestOptions()
options.kind = .returnTrip
options.laps = 1
options.speed = 3
var session = try TestRun(points: [Waypoint("31.24,121.49"), Waypoint("31.24,121.491")],
                          options: options)
try session.play()
try session.advance(by: 2)
print(session.fix.location.coordinate, NMEA.encode(session.fix))
```

也可以先启动一台开发用模拟器，再执行 `swift run routecast examples/walk.gpx --simulator`。该命令使用 [Apple 模拟器位置测试接口](https://developer.apple.com/documentation/xcode/simulating-location-in-tests)。正常完成时清除模拟位置。强制退出后可用 `xcrun simctl location booted clear` 恢复。

## 验证与上游对照

```sh
sh test.sh
xcodebuild -project App/RouteCast.xcodeproj -scheme RouteCastDemo \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

`sh test.sh` 检查分段路线、手绘闭合、日期变更线、中段起跑、实时速度、暂停、短暂停顿、转弯减速、重复模式、目标值、摇杆巡航、URL 指令、备份去重与 GPX/NMEA 双向转换，实际发送 11 个本机 UDP 数据报。在 macOS 还会运行界面状态测试、检查工程配置并编译本地 App。地图搜索和道路规划的线上返回、用户设备的定位授权和快捷指令触发需要在对应系统试用，自动化测试使用虚构坐标。

有完整 Xcode 和 iPhone 模拟器运行时时，在本目录执行 `python3 test_simulator.py`。它创建单独的临时 iPhone，运行 [XCTest 操作测试](Tests/RouteCastUITests.swift)，结束后删除这台临时设备。流程会加载自带路线，依次开始、暂停、继续和停止，再打开实测面板，检查导出按钮与 RMC、GGA 报文。

对照 [Reloc 项目说明](https://github.com/Reukix/Reloc/blob/5ee13f299d02a16b49c3e9623b78bce025ce409f/README.md) 独立实现测试功能。真实位置只在用户点「读取一次设备位置」时用于偏差对照，不计入测试轨迹。测试范围为自有 App、本机回环接收器和官方模拟器。没有接入 iAP2、MFi 或系统私有定位服务，不修改真机系统位置。当前使用 WGS-84、Apple 底图和中文界面，不含其他坐标系转换、第三方瓦片、地形高程服务或后台保活。
