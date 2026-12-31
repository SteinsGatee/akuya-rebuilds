import Foundation
import CoreGraphics
import RouteKit

@main
struct PlaybackChecks {
    static func main() throws {
        var player = try Playback(url: URL(fileURLWithPath: "examples/walk.gpx"))
        precondition(player.route.points.count == 4 && player.route.duration == 10)
        precondition(player.heading == "东 90°" && !player.playing)
        let screen = CGRect(x: 32, y: 32, width: 270, height: 156)
        let transform = player.projection.transform(in: screen)
        let points = player.projection.points.map { $0.applying(transform) }
        precondition(points[0].x < points[1].x && points[0].y == points[1].y)
        precondition(points[1] == points[2] && points[3].y < points[2].y)
        precondition(points.allSatisfy { screen.insetBy(dx: -0.01, dy: -0.01).contains($0) })

        try player.play(now: 100)
        try player.advance(now: 102)
        precondition(player.elapsed == 2 && abs(player.fix.lon - 121.490030) < 0.0000001)
        try player.changeRate(2, now: 103)
        try player.advance(now: 104)
        precondition(player.elapsed == 5 && player.fix.speed == 0 && player.heading == "停留")
        let sentence = NMEA.encode(player.fix).split(whereSeparator: \.isNewline)
        let rmc = try NMEA.verifiedPayload(String(sentence[0]))
        precondition(rmc[1] == "090000.00" && rmc[7] == "0.00")
        player.pause()
        try player.advance(now: 111)
        precondition(player.elapsed == 5 && !player.playing)
        try player.seek(8)
        precondition(player.heading == "北 0°" && player.fix.altitude == 4.5)
        precondition(player.fix.location.timestamp == player.fix.time)
        try player.play(now: 111)
        try player.advance(now: 115)
        precondition(player.atEnd && !player.playing && player.heading == "终点")
        try player.play(now: 120)
        precondition(player.elapsed == 0 && player.playing)
        try player.seek(100)
        precondition(player.atEnd && !player.playing)
        try player.seek(-1)
        precondition(player.elapsed == 0)
        precondition(Playback.clock(59.98) == "01:00.0")

        let start = Date(timeIntervalSince1970: 0)
        let one = try Route([Fix(lat: 1, lon: 1, time: start)])
        var still = try Playback(name: "one point", route: one)
        try still.play(now: 100)
        precondition(!still.playing)
        let dot = still.projection.point(for: still.fix).applying(still.projection.transform(in: screen))
        precondition(abs(dot.x - screen.midX) < 0.01 && abs(dot.y - screen.midY) < 0.01)

        let crossing = try Route([Fix(lat: 0, lon: 179.99, time: start),
                                  Fix(lat: 0, lon: -179.99, time: start.addingTimeInterval(2))])
        var crossingPlayer = try Playback(name: "crossing", route: crossing)
        try crossingPlayer.seek(1)
        let plot = crossingPlayer.projection
        let center = plot.point(for: crossingPlayer.fix).applying(plot.transform(in: screen))
        precondition(abs(center.x - screen.midX) < 0.01 && abs(center.y - screen.midY) < 0.01)
        print("App sample, playback clock, scrubbing, RMC, end, replay and projection verified")
    }
}
