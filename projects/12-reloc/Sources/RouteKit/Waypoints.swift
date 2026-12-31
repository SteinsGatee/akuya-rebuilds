import Foundation

/// WGS-84 coordinates used only by the test runner. Distances are in metres.
public struct Waypoint: Hashable, Sendable, Codable {
    public let lat: Double
    public let lon: Double
    public let altitude: Double

    public init(lat: Double, lon: Double, altitude: Double = 0) throws {
        guard (-90...90).contains(lat), (-180...180).contains(lon), altitude.isFinite else {
            throw RouteError("纬度应在 ±90° 内，经度应在 ±180° 内，海拔应为数字")
        }
        self.lat = lat
        self.lon = lon
        self.altitude = altitude
    }

    public init(_ fix: Fix) {
        lat = fix.lat
        lon = fix.lon
        altitude = fix.altitude
    }

    public init(_ text: String) throws {
        let fields = text.replacingOccurrences(of: "，", with: ",").components(separatedBy: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        guard (2...3).contains(fields.count), let lat = Double(fields[0]), let lon = Double(fields[1]),
              let altitude = Double(fields.count == 3 ? fields[2] : "0") else {
            throw RouteError("请按 纬度,经度,海拔 输入，海拔可省略")
        }
        try self.init(lat: lat, lon: lon, altitude: altitude)
    }

    public init(from decoder: Decoder) throws {
        let row = try decoder.container(keyedBy: CodingKeys.self)
        try self.init(lat: row.decode(Double.self, forKey: .lat),
                      lon: row.decode(Double.self, forKey: .lon),
                      altitude: row.decodeIfPresent(Double.self, forKey: .altitude) ?? 0)
    }

    public var text: String {
        String(format: "%.7f, %.7f, %.1f", locale: Locale(identifier: "en_US_POSIX"), lat, lon, altitude)
    }

    public func distance(to other: Waypoint) -> Double {
        let r = Double.pi / 180
        let latitude = (other.lat - lat) * r
        let longitude = (other.lon - lon).remainder(dividingBy: 360) * r
        let h = pow(sin(latitude / 2), 2) + cos(lat * r) * cos(other.lat * r) * pow(sin(longitude / 2), 2)
        return 12_742_000 * asin(sqrt(min(1, max(0, h))))
    }

    public func heading(to other: Waypoint) -> Double {
        let r = Double.pi / 180
        let a = lat * r, b = other.lat * r
        let delta = (other.lon - lon).remainder(dividingBy: 360) * r
        let course = atan2(sin(delta) * cos(b), cos(a) * sin(b) - sin(a) * cos(b) * cos(delta)) / r
        return (course + 360).truncatingRemainder(dividingBy: 360)
    }

    public func moved(metres: Double, heading: Double) throws -> Waypoint {
        let r = Double.pi / 180
        let angle = metres / 6_371_000, north = lat * r, bearing = heading * r
        let next = asin(min(1, max(-1, sin(north) * cos(angle) + cos(north) * sin(angle) * cos(bearing))))
        let dLon = atan2(sin(bearing) * sin(angle) * cos(north), cos(angle) - sin(north) * sin(next))
        return try Waypoint(lat: next / r, lon: (lon + dLon / r).remainder(dividingBy: 360), altitude: altitude)
    }
}

public extension Route {
    /// Assign synthetic timestamps when a drawing or a map search only supplies geometry.
    init(waypoints: [Waypoint], speed: Double, start: Date = Date()) throws {
        guard speed.isFinite, speed > 0 else { throw RouteError("速度须大于零") }
        var fixes = [Fix]()
        var date = start
        for point in waypoints {
            if let last = fixes.last {
                let distance = Waypoint(last).distance(to: point)
                date.addTimeInterval(max(0.01, distance / speed))
            }
            fixes.append(try Fix(lat: point.lat, lon: point.lon, altitude: point.altitude, time: date))
        }
        try self.init(fixes)
    }

    func gpx(name: String, waypointsOnly: Bool = false) -> Data {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let safeName = name.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        let tag = waypointsOnly ? "wpt" : "trkpt"
        var lines = [#"<?xml version="1.0" encoding="UTF-8"?>"#,
                     #"<gpx version="1.1" creator="RouteCast" xmlns="http://www.topografix.com/GPX/1/1">"#]
        if !waypointsOnly { lines.append("<trk><name>\(safeName)</name><trkseg>") }
        for p in points {
            lines.append("<\(tag) lat=\"\(p.lat)\" lon=\"\(p.lon)\"><ele>\(p.altitude)</ele><time>\(formatter.string(from:p.time))</time></\(tag)>")
        }
        if !waypointsOnly { lines.append("</trkseg></trk>") }
        lines.append("</gpx>")
        return Data((lines.joined(separator:"\n") + "\n").utf8)
    }
}

public enum TrackEditing {
    public static func closeDrawing(_ points: [Waypoint], within metres: Double = 12) -> [Waypoint] {
        guard points.count >= 4, let first = points.first, let last = points.last,
              first.distance(to: last) <= metres else { return points }
        return Array(points.dropLast()) + [first]
    }

    /// Preserve direction and all intermediate stops. Never silently fill a failed leg with a straight line.
    public static func directions(stops: [Waypoint],
                                  leg: (Waypoint, Waypoint) async throws -> [Waypoint]) async throws -> [Waypoint] {
        guard stops.count > 1 else { throw RouteError("还需要一个途经点或终点") }
        var output = [Waypoint]()
        for (start, end) in zip(stops, stops.dropFirst()) {
            try Task.checkCancellation()
            let segment = try await leg(start,end)
            guard segment.count > 1 else { throw RouteError("途经点之间没有可用路线") }
            var along = 0.0
            let length = zip(segment, segment.dropFirst()).reduce(0.0) { $0 + $1.0.distance(to:$1.1) }
            guard length > 0 else { throw RouteError("两个途经点重合") }
            for (i,p) in segment.enumerated() {
                if i > 0 { along += segment[i-1].distance(to:p) }
                if let last = output.last, last.distance(to:p) < 0.05 { continue }
                let height = start.altitude + (end.altitude - start.altitude) * along / length
                output.append(try Waypoint(lat:p.lat, lon:p.lon, altitude:height))
            }
        }
        return output
    }
}
