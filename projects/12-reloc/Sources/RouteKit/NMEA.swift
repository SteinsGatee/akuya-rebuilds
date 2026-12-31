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

public extension NMEA {
    /// Parse the two simulated sentences emitted by RouteCast and verify they describe a single fix.
    static func decode(_ text: String) throws -> Fix {
        let lines = text.split(whereSeparator:\.isNewline)
        guard lines.count == 2 else { throw RouteError("请提供一组 RMC 和 GGA 报文") }
        let rmc = try verifiedPayload(String(lines[0]))
        let gga = try verifiedPayload(String(lines[1]))
        guard rmc.count == 13, gga.count == 15, rmc[0] == "GPRMC", gga[0] == "GPGGA",
              rmc[2] == "A", rmc[12] == "S", gga[6] == "8",
              rmc[1] == gga[1], Array(rmc[3...6]) == Array(gga[2...5]),
              let knots=Double(rmc[7]), let course=Double(rmc[8]), let elevation=Double(gga[9]),
              gga[10] == "M" else { throw RouteError("需要位置一致且标为模拟数据的 RMC、GGA 报文") }
        func degrees(_ digits: String, _ sign: String, positive: String, negative: String) throws -> Double {
            guard let raw=Double(digits), raw.isFinite, raw >= 0,
                  sign == positive || sign == negative else { throw RouteError("报文经纬度无效") }
            let whole = floor(raw/100), minutes = raw-whole*100
            guard minutes < 60 else { throw RouteError("报文分值应小于 60") }
            return (whole + minutes/60) * (sign == positive ? 1 : -1)
        }
        let parser = DateFormatter()
        parser.locale = Locale(identifier:"en_US_POSIX")
        parser.timeZone = TimeZone(secondsFromGMT:0)
        parser.dateFormat = "ddMMyyHHmmss.SS"
        parser.twoDigitStartDate = Date(timeIntervalSince1970:0)
        guard let time = parser.date(from:rmc[9]+rmc[1]) else { throw RouteError("报文时间无效") }
        return try Fix(lat:degrees(rmc[3],rmc[4],positive:"N",negative:"S"),
                       lon:degrees(rmc[5],rmc[6],positive:"E",negative:"W"),
                       altitude:elevation, time:time, speed:knots*1852/3600, course:course == 360 ? 0 : course)
    }
}
