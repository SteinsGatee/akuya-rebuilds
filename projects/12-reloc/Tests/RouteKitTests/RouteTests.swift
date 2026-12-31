import Foundation
import RouteKit

func reject<T>(_ action: @autoclosure () throws -> T) {
    do {
        _ = try action()
        fatalError("Invalid value accepted")
    } catch { }
}

@main struct RouteChecks {
    static func main() async throws {
        try await testRuns()
        try testStorage()
        let start = Date(timeIntervalSince1970: 0)
        let route = try Route([Fix(lat: 0, lon: 179.99, time: start),
                               Fix(lat: 0, lon: -179.99, time: start.addingTimeInterval(20))])
        let p = try route.at(10)
        precondition(abs(abs(p.lon) - 180) < 0.00001)
        precondition(abs(p.speed - 111.195) < 0.001)
        precondition(abs(p.course - 90) < 0.01)
        reject(try route.at(21))
        let end = try route.at(20)
        precondition(end.speed == 0)

        let sample = "$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47"
        let fields = try NMEA.verifiedPayload(sample)
        precondition(fields[1] == "123519")
        reject(try NMEA.verifiedPayload(sample + "A"))
        reject(try NMEA.verifiedPayload(sample.replacingOccurrences(of: "545", with: "546")))
        let point = try Fix(lat: -12.99999999, lon: -179.99999999, altitude: -12, time: start)
        let frame = NMEA.encode(point)
        precondition(frame.contains("1300.0000,S,18000.0000,W"))
        precondition(frame.contains(",010170,,,S*") && frame.contains(",8,08,0.9,-12.0,M"))
        #if canImport(CoreLocation)
        precondition(point.location.coordinate.latitude == point.lat)
        #endif

        reject(try Fix(lat: 93, lon: 12, time: start))
        reject(try Route(gpx: Data("<gpx><trkpt lat='0' lon='1'/></gpx>".utf8)))
        reject(try Route([p, p]))
        let stop = try Route([Fix(lat: 30, lon: 35, time: start),
                              Fix(lat: 30, lon: 35, time: start.addingTimeInterval(2.5))])
        var fixes = [Fix]()
        try await stop.play(rate: 1000) { fixes.append($0) }
        precondition(fixes.count == 4 && fixes.last?.time == start.addingTimeInterval(2.5))
        precondition(fixes.allSatisfy { $0.speed == 0 })
        print("Dateline, course, pause, final sample, bad inputs and checksums verified")
    }
}
