import Foundation
import Combine
import Network
import RouteKit

enum DeskPage: Hashable { case replay, plan, library, packets }

@MainActor
final class Workspace: ObservableObject {
    static let shared = Workspace(store: FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
        .appendingPathComponent("RouteCast/library.json"))

    @Published var page: DeskPage = .plan
    @Published private(set) var pins = [Waypoint]()
    @Published private(set) var road: [Waypoint]?
    @Published private(set) var run: TestRun?
    @Published private(set) var mode: TestMode = .route
    @Published private(set) var preset: TravelPreset = .walk
    @Published private(set) var speed = TravelPreset.walk.metresPerSecond
    @Published var kind: CourseKind = .once
    @Published var startFraction = 0.0
    @Published var distanceText = ""
    @Published var lapText = "1"
    @Published var slowTurns = false
    @Published var stops = false
    @Published var locked = false
    @Published var drawing = false
    @Published var follow = false
    @Published var zoomRequest = 0
    @Published var error: String?
    @Published var message = "地图点选、搜索或输入 WGS-84 经纬度。"
    @Published var name = ""
    @Published var group = ""
    @Published var note = ""
    @Published private(set) var editing: UUID?
    @Published private(set) var library = RouteLibrary()
    @Published private(set) var packets = [String]()
    @Published private(set) var recording = [Fix]()
    @Published var port = "10240"
    @Published private(set) var connected = false
    private var connection: NWConnection?
    private var previous: TimeInterval?
    private let store: URL

    var path: [Waypoint] { road ?? pins }
    var effective: [Waypoint] { mode == .route ? path : Array(pins.prefix(1)) }
    var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
    var savedPoints: [Waypoint] { mode == .route ? path : latest.map { [$0] } ?? [] }
    var inProgress: Bool { run != nil && run?.finished != true }
    var canEdit: Bool { mode != .route || !inProgress }
    var latest: Waypoint? { run.map { Waypoint($0.fix) } ?? pins.last }

    init(store:URL) {
        self.store = store
        if FileManager.default.fileExists(atPath:store.path) {
            do { try library.merge(Data(contentsOf:store)) }
            catch { self.error = "无法读取收藏。"+error.localizedDescription }
        }
    }

    func attempt(_ action: () throws -> Void) {
        do { try action() }
        catch { self.error = error.localizedDescription }
    }

    func setMode(_ next:TestMode) {
        guard next != mode else { return }
        let anchor = latest
        stop()
        mode = next
        drawing = false
        locked = false
        if next != .route, let anchor {
            pins = [anchor]
            road = nil
            clearIdentity()
        }
    }

    func setPreset(_ next:TravelPreset) {
        preset = next
        setSpeed(next.metresPerSecond)
    }

    func setSpeed(_ value:Double) {
        attempt {
            guard (0.1...120).contains(value) else { throw RouteError("速度超出范围") }
            try run?.setSpeed(value)
            speed = value
        }
    }

    func add(_ p:Waypoint) {
        guard canEdit else { return }
        if run?.finished == true { stop() }
        road = nil
        if mode == .route {
            pins.append(p)
        } else {
            pins = [p]
            attempt { try run?.relocate(p) }
        }
        message = p.text
    }

    func edit(_ index:Int, point:Waypoint) {
        guard canEdit, pins.indices.contains(index) else { return }
        if mode != .route { add(point); return }
        if run?.finished == true { stop() }
        pins[index] = point
        road = nil
    }

    func remove(_ index:Int) {
        guard !inProgress,pins.indices.contains(index) else { return }
        stop()
        pins.remove(at:index)
        road = nil
    }

    func reorder(_ index:Int, by delta:Int) {
        guard !inProgress, pins.indices.contains(index), pins.indices.contains(index+delta) else { return }
        stop()
        pins.swapAt(index,index+delta)
        road = nil
    }

    func clearIdentity() { editing = nil; name = ""; group = ""; note = "" }

    func clear() {
        stop()
        pins = []
        road = nil
        clearIdentity()
        message = "点地图添加位置，或开启手绘轨迹。"
    }

    func draw(_ point:Waypoint, ended:Bool) {
        guard mode == .route && canEdit && drawing else { return }
        if pins.last.map({ $0.distance(to:point) >= 2 }) ?? true { add(point) }
        if ended {
            pins = TrackEditing.closeDrawing(pins)
            message = pins.first == pins.last && pins.count > 2 ? "已吸附到起点，轨迹闭合。" : "已绘制 \(pins.count) 个点。"
        }
    }

    func useRoad(_ points:[Waypoint], for original:[Waypoint]) {
        guard original == pins, !inProgress else { return }
        road = points
        zoomRequest += 1
        message = "已连接 \(pins.count) 个途经点，共 \(points.count) 个道路采样点。"
    }

    func direct() {
        guard !inProgress else { return }
        road = nil
        message = "按途经点顺序连线。"
    }

    func load(_ item:Bookmark) {
        stop()
        mode = item.isRoute ? .route : .stationary
        editing = item.id
        name = item.name
        group = item.group
        note = item.note
        pins = item.points
        road = nil
        drawing = false
        zoomRequest += 1
        page = .plan
        message = "已载入 \(item.name)"
    }

    func importRoute(_ route:Route, title:String) {
        load(Bookmark(name:title,points:route.points.map(Waypoint.init)))
        editing = nil
    }

    func changeLibrary(_ edit: (inout RouteLibrary) throws -> Void) throws {
        var next = library
        try edit(&next)
        try FileManager.default.createDirectory(at:store.deletingLastPathComponent(),withIntermediateDirectories:true)
        try next.backup().write(to:store,options:.atomic)
        library = next
    }

    func save(copy:Bool = false) throws {
        let id = copy ? UUID() : editing ?? UUID()
        let candidate = Bookmark(id:id,name:name,group:group,note:note,points:savedPoints)
        try changeLibrary { try $0.save(candidate) }
        editing = id
        message = "已保存 \(candidate.name)"
    }

    func removeBookmark(_ id:UUID) throws {
        try changeLibrary { $0.remove(id:id) }
        if editing == id { editing = nil }
    }

    func merge(_ bytes:Data) throws {
        var count = 0
        try changeLibrary { count = try $0.merge(bytes) }
        message = "新增 \(count) 个收藏，已有内容保留。"
    }

    func options() throws -> TestOptions {
        var config = TestOptions()
        config.mode = mode
        config.speed = speed
        config.kind = kind
        if mode == .route {
            config.startFraction = startFraction
            config.slowTurns = slowTurns
            config.stopEvery = stops ? 100 : nil
            if kind != .once && !lapText.isEmpty {
                guard let laps=Int(lapText),laps>0 else { throw RouteError("圈数填写正整数，或留空") }
                config.laps = laps
            }
        }
        if mode != .stationary && !distanceText.isEmpty {
            guard let km=Double(distanceText), km.isFinite, km>0 else { throw RouteError("目标公里数应大于零，或留空") }
            config.maxMetres = km*1000
        }
        return config
    }

    func start(time:TimeInterval? = nil, date:Date = Date()) throws {
        if !inProgress {
            run = try TestRun(points:effective,options:options(),epoch:date)
            recording = []
            packets = []
            drawing = false
        }
        try run?.play()
        previous = time ?? now
        if let fix=run?.fix,recording.isEmpty { record(fix) }
        message = "正在向测试面板回放。"
    }

    func pause() {
        attempt { try run?.pause() }
        previous = nil
        if inProgress { message = "已暂停，点继续可从当前位置出发。" }
    }

    func stop() {
        previous = nil
        run = nil
        locked = false
        message = "已停止，上一段测试记录仍可导出。"
    }

    func tick(_ now:TimeInterval) throws {
        guard let baseline=previous,run?.playing == true else { return }
        previous = now
        try run?.advance(by:max(0,now-baseline))
        guard let run else { return }
        let elapsed = recording.last.map { run.fix.time.timeIntervalSince($0.time) } ?? 1
        if elapsed >= 1 || (run.finished && elapsed > 0.001) { record(run.fix) }
        if run.finished {
            previous = nil
            message = "已达到目标，测试结束。"
        }
    }

    func steer(x:Double,y:Double) {
        guard inProgress || hypot(x,y) > 0.04 else { return }
        attempt {
            if !inProgress { try start() }
            try run?.steer(x:x,y:y,lock:locked)
        }
    }

    func handle(_ command:RouteCommand) throws {
        page = .plan
        switch command {
        case .stop: stop()
        case .pause: pause()
        case .start: try start()
        case .point(let point):
            clear()
            mode = .stationary
            add(point)
            zoomRequest += 1
            try start()
        case .route(let points):
            clear()
            mode = .route
            pins = points
            zoomRequest += 1
            try start()
        case .favorite(let name):
            load(try library.find(name))
            try start()
        }
    }

    func setUDP(_ enabled:Bool) throws {
        connection?.cancel()
        connection = nil
        connected = false
        guard enabled else { return }
        guard let value = UInt16(port), value > 0, let endpoint = NWEndpoint.Port(rawValue:value) else {
            throw RouteError("请输入 1 到 65535 之间的本地端口")
        }
        let channel = NWConnection(host:"127.0.0.1",port:endpoint,using:.udp)
        channel.start(queue:.main)
        connection = channel
        connected = true
    }

    private func record(_ fix:Fix) {
        let pair = NMEA.encode(fix)
        recording.append(fix)
        packets.insert(pair,at:0)
        if packets.count > 50 { packets.removeLast() }
        connection?.send(content:Data(pair.utf8),completion:.contentProcessed { [weak self] error in
            if let error {
                Task { @MainActor in
                    self?.error = "回环发送失败。"+error.localizedDescription
                    try? self?.setUDP(false)
                }
            }
        })
    }
}
