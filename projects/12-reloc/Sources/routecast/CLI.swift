import Foundation
import RouteKit
#if os(Linux)
import Glibc
#else
import Darwin
#endif

/// The only transport is loopback. Each datagram carries one complete fix.
final class Loopback {
    let fd: Int32
    init(_ port: UInt16) throws {
        #if os(Linux)
        let kind = Int32(SOCK_DGRAM.rawValue)
        #else
        let kind = SOCK_DGRAM
        #endif
        fd = socket(AF_INET, kind, 0)
        guard fd >= 0 else { throw RouteError("无法打开 UDP") }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard result == 0 else { throw RouteError("UDP 连接失败") }
    }
    func write(_ data: Data) throws {
        let sent = data.withUnsafeBytes { send(fd, $0.baseAddress, data.count, 0) }
        if sent != data.count { throw RouteError("UDP 发送失败，请先启动接收端") }
    }
    deinit { close(fd) }
}

let usage = """
routecast FILE.gpx [--rate 1] [--hz 1] [--udp PORT | --gpx | --xcode | --simulator]
    [--speed MPS] [--start FRACTION] [--loop LAPS | --return LAPS] [--distance METRES] [--stops METRES] [--turns]
routecast --point LAT,LON[,ALT] --seconds N [--heading DEGREES] [--speed MPS] [--rate 1] [--hz 1]
routecast --verify < route.nmea
routecast --decode < route.nmea > restored.gpx
"""

@main struct RouteCast {
    static func main() async {
        do { try await run() } catch {
            FileHandle.standardError.write(Data("routecast: \(error)\n".utf8))
            exit(1)
        }
    }

    static func run() async throws {
        var args = CommandLine.arguments.dropFirst()
        guard let path = args.popFirst(), path != "--help" else { print(usage); return }
        if path == "--verify" {
            var count = 0
            while let line = readLine() {
                _ = try NMEA.verifiedPayload(line)
                count += 1
            }
            guard count > 0 else { throw RouteError("没有 NMEA 数据") }
            print("\(count) 条 NMEA 校验通过")
            return
        }
        if path == "--decode" {
            var points = [Fix]()
            while let line = readLine() {
                guard let second = readLine() else { throw RouteError("每组 RMC 后都要有 GGA") }
                points.append(try NMEA.decode(line + "\n" + second))
            }
            try FileHandle.standardOutput.write(contentsOf:Route(points).gpx(name:"NMEA 回读"))
            return
        }
        var rate = 1.0, hz = 1.0
        var udp: Loopback?
        var xcode = false, simulator = false, gpx = false
        var config = TestOptions()
        var anchor: Waypoint?
        var duration: Double?, direction: Double?
        var generated = path == "--point"
        if generated {
            anchor = try Waypoint(args.popFirst() ?? "")
            config.mode = .stationary
        }
        func number() throws -> Double {
            guard let input = args.popFirst(), let value = Double(input), value.isFinite else { throw RouteError(usage) }
            return value
        }
        while let opt = args.popFirst() {
            switch opt {
            case "--rate": rate = try number()
            case "--hz": hz = try number()
            case "--udp":
                guard let port = UInt16(args.popFirst() ?? ""), port > 0 else { throw RouteError(usage) }
                udp = try Loopback(port)
            case "--xcode": xcode = true
            case "--gpx": gpx = true
            case "--simulator": simulator = true
            case "--seconds": duration = try number()
            case "--heading":
                direction = try number()
                config.mode = .joystick
            case "--speed":
                config.speed = try number()
                generated = true
            case "--start":
                config.startFraction = try number()
                generated = true
            case "--loop","--return":
                guard let laps = Int(args.popFirst() ?? ""), laps > 0, config.laps == nil else { throw RouteError(usage) }
                config.laps = laps
                config.kind = opt == "--loop" ? .loop : .returnTrip
                generated = true
            case "--distance":
                config.maxMetres = try number()
                generated = true
            case "--stops":
                config.stopEvery = try number()
                generated = true
            case "--turns":
                config.slowTurns = true
                generated = true
            default: throw RouteError(usage)
            }
        }
        guard [udp != nil,xcode,simulator,gpx].filter({ $0 }).count <= 1,
              rate > 0, (0.01...100).contains(hz) else { throw RouteError(usage) }
        let route: Route
        if let anchor {
            guard let duration, duration > 0, duration < 1e9,
                  direction.map({ (0..<360).contains($0) }) ?? true,
                  config.laps == nil, config.startFraction == 0, config.stopEvery == nil,
                  !config.slowTurns else { throw RouteError(usage) }
            route = try Route(waypoints:[anchor],speed:config.speed)
        } else {
            guard direction == nil, duration == nil else { throw RouteError(usage) }
            route = try Route(gpx:Data(contentsOf:URL(fileURLWithPath:path)),speedIfUntimed:config.speed)
        }
        if !generated && (xcode || gpx) {
            try FileHandle.standardOutput.write(contentsOf:route.gpx(name:"RouteCast",waypointsOnly:xcode))
            return
        }
        #if os(macOS)
        func simctl(_ action: [String]) throws {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
            process.arguments = ["simctl", "location", "booted"] + action
            try process.run()
            process.waitUntilExit()
            if process.terminationStatus != 0 { throw RouteError("请先在 Xcode 中启动一个模拟器") }
        }
        defer { if simulator { try? simctl(["clear"]) } }
        #else
        if simulator { throw RouteError("--simulator 需要 macOS 和 Xcode") }
        #endif
        func emit(_ p:Fix) throws {
            #if os(macOS)
            if simulator {
                try simctl(["set", "\(p.lat),\(p.lon)"])
                return
            }
            #endif
            let data = Data(NMEA.encode(p).utf8)
            if let udp { try udp.write(data) }
            else { try FileHandle.standardOutput.write(contentsOf: data) }
        }
        if !generated {
            try await route.play(hz:hz,rate:rate,onFix:emit)
            return
        }
        var test = try TestRun(points:route.points.map(Waypoint.init),options:config,epoch:route.points[0].time)
        if let direction {
            let rad = direction * .pi / 180
            try test.steer(x:sin(rad),y: -cos(rad),lock:true)
        }
        try test.play()
        var output = [Fix]()
        let epoch = ContinuousClock.now
        while true {
            try Task.checkCancellation()
            if xcode || gpx { output.append(test.fix) }
            else {
                let offset = test.elapsed/rate
                guard offset < 1e10 else { throw RouteError("回放时长超出范围") }
                try await Task.sleep(until:epoch.advanced(by:.seconds(offset)),clock:.continuous)
                try emit(test.fix)
            }
            let left = duration.map { $0 - test.elapsed } ?? .infinity
            if test.finished || left < 1e-8 { break }
            try test.advance(by:min(1/hz,left))
        }
        if !output.isEmpty {
            let data = try Route(output).gpx(name:"RouteCast 测试",waypointsOnly:xcode)
            try FileHandle.standardOutput.write(contentsOf:data)
        }
    }
}
