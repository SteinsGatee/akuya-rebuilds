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
routecast FILE.gpx [--rate 1] [--hz 1] [--udp PORT | --xcode | --simulator]
routecast --verify < route.nmea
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
        let route = try Route(gpx: Data(contentsOf: URL(fileURLWithPath: path)))
        var rate = 1.0, hz = 1.0
        var udp: Loopback?
        var xcode = false, simulator = false
        while let opt = args.popFirst() {
            switch opt {
            case "--rate": rate = Double(args.popFirst() ?? "") ?? 0
            case "--hz": hz = Double(args.popFirst() ?? "") ?? 0
            case "--udp":
                guard let port = UInt16(args.popFirst() ?? ""), port > 0 else { throw RouteError(usage) }
                udp = try Loopback(port)
            case "--xcode": xcode = true
            case "--simulator": simulator = true
            default: throw RouteError(usage)
            }
        }
        guard [udp != nil, xcode, simulator].filter({ $0 }).count <= 1 else { throw RouteError(usage) }
        if xcode {
            let iso = ISO8601DateFormatter()
            iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            print(#"<?xml version="1.0"?><gpx version="1.1" creator="RouteCast" xmlns="http://www.topografix.com/GPX/1/1">"#)
            for p in route.points {
                print("<wpt lat=\"\(p.lat)\" lon=\"\(p.lon)\"><ele>\(p.altitude)</ele><time>\(iso.string(from: p.time))</time></wpt>")
            }
            print("</gpx>")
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
        try await route.play(hz: hz, rate: rate) { p in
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
    }
}
