import AppIntents
import RouteKit

struct BeginRouteCast: AppIntent {
    static var title: LocalizedStringResource = "开始或继续路线测试"
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        try Workspace.shared.handle(.start)
        return .result()
    }
}

struct EndRouteCast: AppIntent {
    static var title: LocalizedStringResource = "停止路线测试"
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        try Workspace.shared.handle(.stop)
        return .result()
    }
}

struct BookmarkRouteCast: AppIntent {
    static var title: LocalizedStringResource = "运行收藏的路线或定点"
    static var openAppWhenRun = true
    @Parameter(title:"收藏名称或 ID") var key: String
    @MainActor func perform() async throws -> some IntentResult {
        try Workspace.shared.handle(.favorite(key))
        return .result()
    }
}

struct PointRouteCast: AppIntent {
    static var title: LocalizedStringResource = "在指定坐标开始定点测试"
    static var openAppWhenRun = true
    @Parameter(title:"纬度") var latitude: Double
    @Parameter(title:"经度") var longitude: Double
    @Parameter(title:"海拔（米）",default:0) var altitude: Double
    @MainActor func perform() async throws -> some IntentResult {
        try Workspace.shared.handle(.point(Waypoint(lat:latitude,lon:longitude,altitude:altitude)))
        return .result()
    }
}

struct RouteCastShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent:BeginRouteCast(),phrases:["用\(.applicationName)开始路线测试"],
                    shortTitle:"开始路线测试",systemImageName:"play.circle")
        AppShortcut(intent:EndRouteCast(),phrases:["用\(.applicationName)停止路线测试"],
                    shortTitle:"停止路线测试",systemImageName:"stop.circle")
        AppShortcut(intent:BookmarkRouteCast(),phrases:["用\(.applicationName)运行收藏路线"],
                    shortTitle:"运行收藏路线",systemImageName:"bookmark")
        AppShortcut(intent:PointRouteCast(),phrases:["用\(.applicationName)进行定点测试"],
                    shortTitle:"定点测试",systemImageName:"mappin")
    }
}
