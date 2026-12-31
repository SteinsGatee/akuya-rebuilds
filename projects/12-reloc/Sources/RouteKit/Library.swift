import Foundation

public struct Bookmark: Codable, Sendable, Equatable, Identifiable {
    public let id: UUID
    public var name: String
    public var group: String
    public var note: String
    public var points: [Waypoint]

    public init(id: UUID = UUID(), name: String, group: String = "", note: String = "", points: [Waypoint]) {
        self.id = id
        self.name = name.trimmingCharacters(in:.whitespacesAndNewlines)
        self.group = group.trimmingCharacters(in:.whitespacesAndNewlines)
        self.note = note
        self.points = points
    }

    public var isRoute: Bool { points.count > 1 }
}

public struct RouteLibrary: Sendable {
    public private(set) var items = [Bookmark]()
    public init() {}

    public var groups: [String] { Array(Set(items.map(\.group).filter { !$0.isEmpty })).sorted() }

    public func search(_ text:String, group:String = "") -> [Bookmark] {
        let query = text.trimmingCharacters(in:.whitespacesAndNewlines)
        return items.filter { item in
            (group.isEmpty || item.group == group) &&
                (query.isEmpty || [item.name,item.group,item.note].contains { $0.localizedCaseInsensitiveContains(query) })
        }
    }

    public mutating func save(_ item: Bookmark) throws {
        guard !item.name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty, !item.points.isEmpty else {
            throw RouteError("收藏需要名称和至少一个位置")
        }
        if let index = items.firstIndex(where: { $0.id == item.id }) { items[index] = item }
        else { items.append(item) }
    }

    public mutating func remove(id: UUID) { items.removeAll { $0.id == id } }

    public func find(_ key: String) throws -> Bookmark {
        if let id = UUID(uuidString:key), let item = items.first(where: { $0.id == id }) { return item }
        let matches = items.filter { $0.name == key }
        guard matches.count == 1 else { throw RouteError("找不到唯一收藏，请使用名称或收藏 ID") }
        return matches[0]
    }

    private struct Archive: Codable {
        var version: Int
        var items: [Bookmark]
    }

    public func backup() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted,.sortedKeys]
        return try encoder.encode(Archive(version:1,items:items))
    }

    @discardableResult
    public mutating func merge(_ data:Data) throws -> Int {
        let archive = try JSONDecoder().decode(Archive.self,from:data)
        guard archive.version == 1 else { throw RouteError("不支持的收藏备份版本") }
        var copy = self
        let count = items.count
        for item in archive.items {
            if copy.items.contains(where: { $0.id == item.id || ($0.name == item.name && $0.points == item.points) }) { continue }
            try copy.save(item)
        }
        self = copy
        return items.count - count
    }
}

/// Local test actions. No URL may name a network host, file, process or external location service.
public enum RouteCommand: Sendable, Equatable {
    case point(Waypoint)
    case route([Waypoint])
    case favorite(String)
    case start, pause, stop

    public init(url: URL) throws {
        guard let parts = URLComponents(url:url,resolvingAgainstBaseURL:false),
              parts.scheme?.lowercased() == "routecast", parts.path.isEmpty || parts.path == "/",
              parts.user == nil, parts.password == nil, parts.port == nil else { throw RouteError("无效的 RouteCast 链接") }
        let params = parts.queryItems ?? []
        func entry(_ name:String) -> String? { params.first { $0.name == name }?.value }
        switch parts.host?.lowercased() {
        case "start":
            if params.isEmpty { self = .start }
            else {
                guard let lat=entry("lat"), let lon=entry("lon") else { throw RouteError("需要 lat、lon 参数") }
                self = .point(try Waypoint([lat,lon,entry("alt") ?? "0"].joined(separator:",")))
            }
        case "route":
            let list = try params.filter { $0.name == "point" }.map { try Waypoint($0.value ?? "") }
            guard list.count >= 2 else { throw RouteError("路线至少需要两个 point 参数") }
            self = .route(list)
        case "favorite":
            guard let key=entry("id") ?? entry("name"), !key.isEmpty else { throw RouteError("需要收藏 ID 或名称") }
            self = .favorite(key)
        case "pause": self = .pause
        case "stop": self = .stop
        default: throw RouteError("未知操作")
        }
    }
}
