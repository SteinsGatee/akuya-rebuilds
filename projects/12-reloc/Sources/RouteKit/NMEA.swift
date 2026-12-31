import Foundation

public enum NMEA {
    private static func sentence(_ payload: String) -> String {
        let checksum = payload.utf8.reduce(UInt8(0), ^)
        return "$" + payload + String(format: "*%02X\r\n", checksum)
    }

    static func coordinate(_ x: Double, isLatitude: Bool) -> String {
        // Round before splitting the degrees to carry 59.99999 minutes.
        let units = Int((abs(x) * 600_000).rounded())
        let direction = isLatitude ? (x < 0 ? "S" : "N") : (x < 0 ? "W" : "E")
        let format = isLatitude ? "%02d%02d.%04d," : "%03d%02d.%04d,"
        return String(format: format, units / 600_000, units / 10_000 % 60,
                      units % 10_000) + direction
    }

    public static func encode(_ p: Fix) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let t = calendar.dateComponents([.year,.month,.day,.hour,.minute,.second,.nanosecond], from: p.time)
        let clock = String(format: "%02d%02d%02d.%02d", t.hour!, t.minute!, t.second!, t.nanosecond! / 10_000_000)
        let day = String(format: "%02d%02d%02d", t.day!, t.month!, t.year! % 100)
        let position = coordinate(p.lat, isLatitude: true) + "," + coordinate(p.lon, isLatitude: false)
        let motion = String(format: "%.2f,%.2f", p.speed * 3600 / 1852, p.course)
        let alt = String(format: "%.1f", p.altitude)
        return sentence("GPRMC,\(clock),A,\(position),\(motion),\(day),,,S") +
               sentence("GPGGA,\(clock),\(position),8,08,0.9,\(alt),M,0.0,M,,")
    }

    public static func verifiedPayload(_ line: String) throws -> [String] {
        let trimmed = line.trimmingCharacters(in: .newlines)
        let parts = trimmed.dropFirst().split(separator: "*", omittingEmptySubsequences: false)
        guard trimmed.first == "$", parts.count == 2, parts[1].count == 2,
              let checksum = UInt8(parts[1], radix: 16),
              parts[0].utf8.reduce(UInt8(0), ^) == checksum else {
            throw RouteError("NMEA 校验失败")
        }
        return parts[0].components(separatedBy: ",")
    }
}
