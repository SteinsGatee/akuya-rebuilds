import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif
#if canImport(CoreLocation)
import CoreLocation
#endif

public struct RouteError: LocalizedError, CustomStringConvertible {
    public var errorDescription: String? { description }
    public let description: String
    public init(_ message: String) { description = message }
}

public struct Fix: Sendable, Equatable {
    public let lat: Double
    public let lon: Double
    public let altitude: Double
    public let time: Date
    public let speed: Double // metres per second
    public let course: Double // clockwise from true north

    public init(lat: Double, lon: Double, altitude: Double = 0, time: Date,
                speed: Double = 0, course: Double = 0) throws {
        guard (-90...90).contains(lat), (-180...180).contains(lon),
              altitude.isFinite, speed.isFinite, speed >= 0, (0..<360).contains(course),
              time.timeIntervalSince1970.isFinite else { throw RouteError("非法定位点") }
        self.lat = lat
        self.lon = lon
        self.altitude = altitude
        self.time = time
        self.speed = speed
        self.course = course
    }

    #if canImport(CoreLocation)
    public var location: CLLocation {
        CLLocation(coordinate: CLLocationCoordinate2D(latitude: lat, longitude: lon),
                   altitude: altitude, horizontalAccuracy: 3, verticalAccuracy: 5,
                   course: course, speed: speed, timestamp: time)
    }
    #endif
}

public struct Route: Sendable {
    public let points: [Fix]
    public var duration: Double { points.last!.time.timeIntervalSince(points[0].time) }

    public init(_ points: [Fix]) throws {
        guard !points.isEmpty else { throw RouteError("找不到轨迹点") }
        for (a, b) in zip(points, points.dropFirst()) where a.time >= b.time {
            throw RouteError("轨迹时间必须严格递增")
        }
        self.points = points
    }

    public init(gpx: Data, speedIfUntimed: Double? = nil, start: Date = Date()) throws {
        let reader = GPXReader()
        reader.allowUntimed = speedIfUntimed != nil
        let parser = XMLParser(data: gpx)
        parser.delegate = reader
        parser.shouldResolveExternalEntities = false
        parser.shouldProcessNamespaces = true
        guard parser.parse(), reader.problem == nil else {
            throw reader.problem ?? RouteError("GPX 格式错误，第 \(parser.lineNumber) 行")
        }
        if reader.untimed > 0, let speed = speedIfUntimed {
            guard reader.untimed == reader.points.count else { throw RouteError("轨迹只能全部带时间，或全部不带时间") }
            try self.init(waypoints: reader.points.map(Waypoint.init), speed: speed, start: start)
        } else {
            try self.init(reader.points)
        }
    }

    // Piecewise linear coordinates on the shortest longitude arc. Speed and
    // course are derived from the segment, so a timed stop has zero speed.
    public func at(_ seconds: Double) throws -> Fix {
        guard seconds.isFinite, seconds >= 0, seconds <= duration else {
            throw RouteError("采样时间超出轨迹")
        }
        let now = points[0].time.addingTimeInterval(seconds)
        if now >= points.last!.time { return points.last! }
        var lo = 0, hi = points.count - 1
        while lo + 1 < hi {
            let mid = (lo + hi) / 2
            if points[mid].time <= now { lo = mid } else { hi = mid }
        }
        let a = points[lo], b = points[hi]
        let dt = b.time.timeIntervalSince(a.time)
        let t = now.timeIntervalSince(a.time) / dt
        let delta = (b.lon - a.lon).remainder(dividingBy: 360)
        let rad = Double.pi / 180
        let p = a.lat * rad, q = b.lat * rad, dl = delta * rad
        let h = pow(sin((q-p)/2), 2) + cos(p) * cos(q) * pow(sin(dl/2), 2)
        let metres = 12_742_000 * asin(sqrt(min(1, max(0, h))))
        let bearing = atan2(sin(dl)*cos(q), cos(p)*sin(q) - sin(p)*cos(q)*cos(dl)) / rad
        return try Fix(lat: a.lat + t * (b.lat - a.lat),
                       lon: (a.lon + t * delta).remainder(dividingBy: 360),
                       altitude: a.altitude + t * (b.altitude - a.altitude),
                       time: now, speed: metres / dt,
                       course: (bearing + 360).truncatingRemainder(dividingBy: 360))
    }

    /// A cancellable feed for iOS testing. No process-wide location hooks.
    public func play(hz: Double = 1, rate: Double = 1,
                     onFix: (Fix) throws -> Void) async throws {
        guard (0.01...100).contains(hz), rate > 0, rate.isFinite else {
            throw RouteError("频率应在 0.01 到 100 Hz 之间，倍率须大于 0")
        }
        let start = ContinuousClock.now
        var frame = 0
        while true {
            try Task.checkCancellation()
            let elapsed = min(duration, Double(frame) / hz)
            let offset = elapsed / rate
            guard offset < 1e10 else { throw RouteError("回放时长超出范围") }
            try await Task.sleep(until: start.advanced(by: .seconds(offset)), clock: .continuous)
            try onFix(at(elapsed))
            if elapsed >= duration { return }
            frame += 1
        }
    }
}

private final class GPXReader: NSObject, XMLParserDelegate {
    var points = [Fix]()
    var problem: RouteError?
    var lat: Double?, lon: Double?, altitude: Double?, time: Date?
    var text = ""
    var inPoint = false
    var allowUntimed = false, hasTimestamp = false
    var untimed = 0
    let iso = ISO8601DateFormatter()
    let fractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                qualifiedName: String?, attributes attrs: [String: String]) {
        text = ""
        if ["trkpt","wpt","rtept"].contains(name) {
            inPoint = true
            lat = attrs["lat"].flatMap(Double.init)
            lon = attrs["lon"].flatMap(Double.init)
            altitude = 0
            time = nil
            hasTimestamp = false
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { text += string }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?,
                qualifiedName: String?) {
        guard inPoint else { return }
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch name {
        case "ele": altitude = Double(value)
        case "time":
            hasTimestamp = true
            time = fractional.date(from: value) ?? iso.date(from: value)
        case "trkpt", "rtept", "wpt":
            inPoint = false
            if !hasTimestamp && allowUntimed {
                untimed += 1
                time = Date(timeIntervalSince1970:0)
            }
            if let lat, let lon, let altitude, let time,
               let point = try? Fix(lat: lat, lon: lon, altitude: altitude, time: time) {
                points.append(point)
            } else {
                problem = RouteError("第 \(points.count+1) 个点的经纬度、海拔或时间无效")
                parser.abortParsing()
            }
        default: break
        }
    }
}
