import Foundation
import CoreGraphics
import RouteKit

/// Elapsed time is always in the GPX clock. The monotonic clock only drives play.
struct Playback {
    let name: String
    let route: Route
    let projection: Projection
    private(set) var elapsed = 0.0
    private(set) var rate = 1.0
    private(set) var fix: Fix
    private var lastTick: TimeInterval?

    var playing: Bool { lastTick != nil }
    var atEnd: Bool { elapsed == route.duration }
    var position: String { String(format: "%.6f, %.6f", fix.lat, fix.lon) }
    var heading: String {
        guard fix.speed > 0 else { return atEnd ? "终点" : "停留" }
        let compass = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"]
        let degrees = Int(fix.course.rounded()) % 360
        return "\(compass[Int((fix.course / 45).rounded()) % 8]) \(degrees)°"
    }

    init(name: String, route: Route) throws {
        self.name = name
        self.route = route
        projection = Projection(route)
        fix = try route.at(0)
    }

    init(url: URL) throws {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        try self.init(name: url.lastPathComponent, route: Route(gpx: data))
    }

    mutating func seek(_ seconds: Double) throws {
        let next = min(max(0, seconds), route.duration)
        fix = try route.at(next)
        elapsed = next
        if atEnd { pause() }
    }

    mutating func play(now: TimeInterval) throws {
        guard route.duration > 0 else { return }
        if atEnd { try seek(0) }
        lastTick = now
    }

    mutating func pause() { lastTick = nil }

    mutating func advance(now: TimeInterval) throws {
        guard let previous = lastTick else { return }
        lastTick = now
        try seek(elapsed + max(0, now - previous) * rate)
    }

    mutating func changeRate(_ multiplier: Double, now: TimeInterval) throws {
        try advance(now: now)
        rate = multiplier
    }

    static func clock(_ seconds: Double) -> String {
        let tenths = Int((seconds * 10).rounded())
        return String(format: "%02d:%02d.%d", tenths / 600, tenths / 10 % 60, tenths % 10)
    }
}

/// An offline equirectangular plot for short routes. Unwrap adjacent longitudes
/// before finding the bounds so a dateline crossing stays a short segment.
struct Projection {
    let points: [CGPoint]
    private let scaleX: Double
    private let origin: Double
    private let bounds: CGRect

    init(_ route: Route) {
        let latitudes = route.points.map(\.lat)
        let center = (latitudes.min()! + latitudes.max()!) / 2
        let width = cos(center * .pi / 180)
        let first = route.points[0].lon
        var last = first, east = 0.0
        var box = CGRect.null
        var vertices = [CGPoint]()
        for point in route.points {
            east += (point.lon - last).remainder(dividingBy: 360)
            last = point.lon
            let vertex = CGPoint(x: east * width, y: -point.lat)
            vertices.append(vertex)
            box = box.union(CGRect(origin: vertex, size: .zero))
        }
        scaleX = width
        origin = first
        bounds = box
        points = vertices
    }

    func point(for fix: Fix) -> CGPoint {
        CGPoint(x: (fix.lon - origin).remainder(dividingBy: 360) * scaleX, y: -fix.lat)
    }

    func transform(in rect: CGRect) -> CGAffineTransform {
        let scale = min(rect.width / max(bounds.width, 1e-10),
                        rect.height / max(bounds.height, 1e-10))
        return CGAffineTransform(translationX: rect.midX, y: rect.midY)
            .scaledBy(x: scale, y: scale)
            .translatedBy(x: -bounds.midX, y: -bounds.midY)
    }
}
