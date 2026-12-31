import SwiftUI
import MapKit
import RouteKit
import UniformTypeIdentifiers

struct ExportDocument: FileDocument {
    static let gpx = UTType(filenameExtension:"gpx") ?? .xml
    static var readableContentTypes: [UTType] { [.data,.json,.plainText,gpx] }
    var data = Data()
    init(data:Data) { self.data = data }
    init(configuration:ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}

@MainActor
final class Transfers: ObservableObject {
    @Published var importing = false
    @Published var exporting = false
    var backup = false
    var document = ExportDocument(data:Data())
    var fileType = UTType.data
    var name = ""

    func pick(backup:Bool = false) {
        self.backup = backup
        importing = true
    }

    func save(_ bytes:Data,as filename:String,type:UTType) {
        fileType = type
        name = filename
        document = ExportDocument(data:bytes)
        exporting = true
    }

    func input(_ url:URL,desk:Workspace) throws {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf:url)
        if backup { try desk.merge(data) }
        else {
            let shape = try Route(gpx:data,speedIfUntimed:desk.speed)
            desk.importRoute(shape,title:url.deletingPathExtension().lastPathComponent)
        }
    }
}

struct DeskHome: View {
    @StateObject private var desk = Workspace.shared
    @StateObject private var files = Transfers()
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection:$desk.page) {
            PlannerView(desk:desk)
                .tabItem { Label("规划",systemImage:"map") }.tag(DeskPage.plan)
            TrackDocument()
                .tabItem { Label("原速回放",systemImage:"play.circle") }.tag(DeskPage.replay)
            LibraryView(desk:desk)
                .tabItem { Label("收藏",systemImage:"bookmark") }.tag(DeskPage.library)
            PacketView(desk:desk)
                .tabItem { Label("实测",systemImage:"waveform.path.ecg") }.tag(DeskPage.packets)
        }
        .tint(.routeAccent)
        .environmentObject(files)
        .fileImporter(isPresented:$files.importing,
                      allowedContentTypes:files.backup ? [.json] : [ExportDocument.gpx,.xml]) { result in
            desk.attempt { try files.input(result.get(),desk:desk) }
        }
        .fileExporter(isPresented:$files.exporting,document:files.document,contentType:files.fileType,
                      defaultFilename:files.name) { result in
            desk.attempt { desk.message = "已导出 \(try result.get().lastPathComponent)" }
        }
        .onOpenURL { url in desk.attempt { try desk.handle(RouteCommand(url:url)) } }
        .onChange(of:phase) { value in
            if value != .active && desk.run?.playing == true { desk.pause() }
        }
        .onChange(of:desk.page) { page in
            if page == .replay && desk.run?.playing == true { desk.pause() }
        }
        .task(id:desk.run?.playing == true) {
            while desk.run?.playing == true && !Task.isCancelled {
                do {
                    try await Task.sleep(for:.milliseconds(100))
                    try desk.tick(desk.now)
                } catch is CancellationError { return }
                catch { desk.pause(); desk.error = error.localizedDescription }
            }
        }
        .alert("RouteCast",isPresented:Binding(get:{desk.error != nil},set:{if !$0 {desk.error=nil}})) {
            Button("知道了",role:.cancel) {}
        } message: { Text(desk.error ?? "") }
    }
}

struct PlannerView: View {
    @ObservedObject var desk: Workspace
    @EnvironmentObject private var files: Transfers
    @StateObject private var search = SearchDesk()
    @State private var layer = 0
    @State private var input = ""
    @State private var editIndex:Int?
    @State private var expanded = false
    @State private var editing = false
    @State private var panel = false
    @State private var clearing = false
    @State private var confirming = false

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:15) {
                HStack {
                    Text("路线实验室").font(.title.bold())
                    Spacer()
                    Button { files.pick() } label: { Image(systemName:"square.and.arrow.down") }
                        .accessibilityLabel("导入 GPX").disabled(desk.inProgress)
                    Button { panel = true } label: { Image(systemName:"bookmark") }
                        .accessibilityLabel("收藏当前位置或轨迹").disabled(desk.pins.isEmpty)
                }
                .buttonStyle(.bordered)
                Picker("测试方式",selection:Binding(get:{desk.mode},set:{next in
                    if next != .route && desk.pins.count > 1 {
                        pendingMode = next
                        confirming = true
                    } else { desk.setMode(next) }
                })) {
                    ForEach(TestMode.allCases,id:\.self) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .disabled(desk.inProgress)
                searchBar
                if desk.pins.isEmpty && desk.mode == .route {
                    Button { sample() } label: {
                        Label("载入江边示例路线",systemImage:"figure.walk")
                    }.buttonStyle(.bordered).accessibilityIdentifier("route.sample")
                }
                map
                metrics
                Text(desk.message).font(.caption).foregroundStyle(.secondary).lineLimit(3)
                transport
                options
                editor
                HStack {
                    Button("导出 GPX",action:exportRoute).disabled(desk.pins.isEmpty)
                    Spacer()
                    Button("清空路线",role:.destructive) { clearing = true }
                        .disabled(desk.pins.isEmpty || desk.inProgress)
                }
            }
            .padding(18)
            .frame(maxWidth:780)
            .frame(maxWidth:.infinity)
        }
        .sheet(isPresented:$panel) { SaveForm(desk:desk) }
        .confirmationDialog("清空当前路线？已保存的收藏不受影响。",isPresented:$clearing) {
            Button("清空",role:.destructive) { desk.clear(); editIndex=nil }
        }
        .confirmationDialog("切换后仅保留最后位置，当前路线将从编辑区移除。",isPresented:$confirming) {
            Button("切换模式",role:.destructive) { desk.setMode(pendingMode); editIndex=nil }
        }
        .onChange(of:search.error) { value in
            if let value { desk.error = value; search.error = nil }
        }
    }

    @State private var pendingMode = TestMode.stationary

    private var searchBar: some View {
        VStack(alignment:.leading,spacing:6) {
            HStack {
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField("搜索地点或街道",text:$search.query)
                if !search.query.isEmpty {
                    Button { search.query = "" } label: { Image(systemName:"xmark.circle.fill") }
                        .buttonStyle(.plain).accessibilityLabel("清除搜索")
                }
                Button { editing.toggle(); editIndex = nil; input = "" } label: {
                    Label("坐标",systemImage:"number")
                }
            }
            ForEach(Array(search.results.enumerated()),id:\.offset) { _,result in
                Button {
                    Task {
                        do {
                            let point = try await search.resolve(result)
                            search.query = ""
                            desk.add(point)
                            desk.zoomRequest += 1
                        } catch { desk.error = error.localizedDescription }
                    }
                } label: {
                    VStack(alignment:.leading) {
                        Text(result.title)
                        Text(result.subtitle).font(.caption).foregroundStyle(.secondary)
                    }.frame(maxWidth:.infinity,alignment:.leading)
                }
                .buttonStyle(.plain)
                Divider()
            }
            if editing {
                HStack {
                    TextField("纬度, 经度, 海拔（米）",text:$input)
                        .textFieldStyle(.roundedBorder)
                    Button(editIndex == nil ? "添加" : "更新") {
                        desk.attempt {
                            let p = try Waypoint(input)
                            if let index=editIndex { desk.edit(index,point:p) }
                            else { desk.add(p) }
                            desk.zoomRequest += 1
                            editing = false
                            editIndex = nil
                        }
                    }
                }
                Text("WGS-84 · 例如 31.24, 121.49, 4").font(.caption).foregroundStyle(.secondary)
            }
        }
        .disabled(!desk.canEdit)
    }

    private var map: some View {
        VStack(spacing:8) {
            WaypointMap(desk:desk,layer:layer,search:search)
                .frame(height:286)
                .overlay(alignment:.topTrailing) {
                    Button { desk.zoomRequest += 1 } label: {
                        Image(systemName:"scope").frame(width:38,height:38).background(.regularMaterial,in:Circle())
                    }
                    .padding(10).buttonStyle(.plain).accessibilityLabel("显示整条轨迹")
                }
                .overlay(alignment:.bottomTrailing) {
                    if desk.mode == .joystick { Stick(desk:desk).padding(14) }
                }
                .clipShape(RoundedRectangle(cornerRadius:18))
            HStack {
                Picker("图层",selection:$layer) {
                    Text("街道").tag(0); Text("卫星").tag(1); Text("混合").tag(2)
                }.pickerStyle(.menu).labelsHidden()
                Spacer()
                if desk.mode == .route {
                    if desk.inProgress {
                        Toggle("跟随",isOn:$desk.follow).fixedSize()
                    } else {
                        Button {
                            if let pos = desk.pins.indices.last { desk.remove(pos) }
                        } label: { Image(systemName:"arrow.uturn.backward") }
                        .disabled(desk.pins.isEmpty).accessibilityLabel("撤回上一个点")
                        Toggle("手绘",isOn:$desk.drawing).fixedSize()
                    }
                } else if desk.mode == .joystick {
                    Toggle("巡航",isOn:$desk.locked)
                        .onChange(of:desk.locked) { value in
                            if !value && desk.inProgress { desk.steer(x:0,y:0) }
                        }.fixedSize()
                    Toggle("跟随",isOn:$desk.follow).fixedSize()
                } else {
                    Text("运行中可重新选点").font(.caption)
                }
            }.toggleStyle(.button)
        }
    }

    private var metrics: some View {
        let speed = desk.run?.fix.speed ?? (desk.mode == .stationary ? 0 : desk.speed)
        return VStack(alignment:.leading,spacing:6) {
            HStack(spacing:4) {
                metric("公里 / 小时",String(format:"%.1f",speed*3.6))
                metric("配速",TravelPreset.pace(speed))
                metric("已行进",String(format:"%.0f m",desk.run?.distance ?? 0))
                metric("完成圈数",String(desk.run?.laps ?? 0))
            }
            if let run=desk.run {
                ProgressView(value:min(1,max(0,run.fraction))).tint(.routeAccent)
                Text("\(Playback.clock(run.elapsed))  ·  \(Waypoint(run.fix).text)")
                    .font(.caption.monospacedDigit()).textSelection(.enabled)
            }
        }.padding(12).background(.secondary.opacity(0.08),in:RoundedRectangle(cornerRadius:14))
    }

    private func metric(_ label:String,_ value:String) -> some View {
        VStack(alignment:.leading,spacing:3) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.subheadline.bold().monospacedDigit()).minimumScaleFactor(0.67).lineLimit(1)
        }.frame(maxWidth:.infinity,alignment:.leading)
    }

    private var transport: some View {
        HStack {
            Button {
                if desk.run?.playing == true { desk.pause() }
                else { desk.attempt { try desk.start() } }
            } label: {
                let playing = desk.run?.playing == true
                Label(playing ? "暂停" : desk.inProgress ? "继续" : "开始测试",
                      systemImage:playing ? "pause.fill" : "play.fill")
                    .frame(maxWidth:.infinity,minHeight:32)
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("route.transport")
            .disabled(desk.effective.count < (desk.mode == .route ? 2 : 1) || search.working)
            Button("停止") { desk.stop() }.disabled(desk.run == nil).buttonStyle(.bordered)
                .accessibilityIdentifier("route.stop")
            Button { desk.page = .packets } label: { Image(systemName:"waveform.path.ecg") }
                .buttonStyle(.bordered).accessibilityLabel("打开实测面板").accessibilityIdentifier("route.packets")
        }
    }

    @ViewBuilder private var options: some View {
        if desk.mode != .stationary {
            Picker("出行方式",selection:Binding(get:{desk.preset},set:{desk.setPreset($0)})) {
                ForEach(TravelPreset.allCases,id:\.self) { Text($0.title).tag($0) }
            }.pickerStyle(.segmented)
            HStack {
                Text("速度").font(.caption)
                Slider(value:Binding(get:{desk.speed},set:desk.setSpeed),in:0.1...40,step:0.1)
                Text(String(format:"%.1f m/s",desk.speed)).monospacedDigit().frame(width:86,alignment:.trailing)
            }
            VStack(alignment:.leading,spacing:10) {
                if desk.mode == .route {
                    Picker("路径模式",selection:$desk.kind) {
                        ForEach(CourseKind.allCases,id:\.self) { Text($0.title).tag($0) }
                    }.pickerStyle(.segmented)
                    HStack {
                        Text("起跑位置").font(.caption)
                        Slider(value:$desk.startFraction,in:0...0.99,step:0.01)
                        Text("\(Int((desk.startFraction*100).rounded()))%").monospacedDigit()
                    }
                    Toggle("转弯减速",isOn:$desk.slowTurns)
                    Toggle("每 100 米停 3 秒",isOn:$desk.stops)
                }
                HStack {
                    TextField("目标公里数",text:$desk.distanceText)
                    if desk.mode == .route && desk.kind != .once { TextField("目标圈数",text:$desk.lapText) }
                }.textFieldStyle(.roundedBorder)
                Text("目标留空表示不限。折返按一个来回计一圈，闭环会连回起点。")
                    .font(.caption).foregroundStyle(.secondary)
            }.disabled(desk.inProgress)
        }
    }

    private var editor: some View {
        VStack(alignment:.leading,spacing:8) {
            if desk.mode == .route {
                HStack {
                    Button(search.working ? "规划中…" : "沿路规划") { plan() }
                        .disabled(desk.pins.count<2 || desk.inProgress || search.working)
                    if desk.road != nil { Button("恢复直线") { desk.direct() }.disabled(desk.inProgress) }
                    Spacer()
                    Text("\(desk.path.count) 个位置").font(.caption)
                }
            }
            if let point = desk.latest, !desk.inProgress {
                Button("用 Apple 地图查询选点地址") {
                    Task {
                        do {
                            let address = try await SearchDesk.address(point)
                            if desk.latest == point { desk.message = address }
                        } catch { desk.error = error.localizedDescription }
                    }
                }.font(.caption)
            }
            DisclosureGroup("编辑位置与海拔",isExpanded:$expanded) {
                LazyVStack {
                    ForEach(desk.pins.indices,id:\.self) { index in
                        HStack {
                            Text("\(index+1)").foregroundStyle(.secondary)
                            Button(desk.pins[index].text) {
                                editIndex = index
                                input = desk.pins[index].text
                                editing = true
                            }.font(.caption.monospacedDigit()).disabled(!desk.canEdit)
                            Spacer()
                            if desk.mode == .route && !desk.inProgress {
                                Button { desk.reorder(index,by:-1) } label: { Image(systemName:"chevron.up") }.disabled(index==0)
                                Button { desk.reorder(index,by:1) } label: { Image(systemName:"chevron.down") }.disabled(index==desk.pins.count-1)
                            }
                            Button(role:.destructive) { desk.remove(index) } label: { Image(systemName:"trash") }
                                .disabled(desk.inProgress)
                        }
                        .buttonStyle(.borderless)
                        Divider()
                    }
                }
            }
        }
    }

    private func sample() {
        desk.attempt {
            guard let url=Bundle.main.url(forResource:"walk",withExtension:"gpx") else {
                throw RouteError("找不到示例轨迹 walk.gpx")
            }
            desk.importRoute(try Route(gpx:Data(contentsOf:url)),title:"江边")
        }
    }

    private func plan() {
        let pins = desk.pins, preset = desk.preset
        search.working = true
        Task {
            defer { search.working = false }
            do {
                let points = try await SearchDesk.plan(pins,preset:preset)
                desk.useRoad(points,for:pins)
            } catch { desk.error = "规划失败。"+error.localizedDescription }
        }
    }

    private func exportRoute() {
        desk.attempt {
            let route = try Route(waypoints:desk.savedPoints,speed:desk.speed)
            files.save(route.gpx(name:desk.name),as:desk.name.isEmpty ? "route.gpx" : desk.name+".gpx",type:ExportDocument.gpx)
        }
    }
}

private struct Stick: View {
    @ObservedObject var desk: Workspace
    @State private var offset = CGSize.zero
    var body: some View {
        ZStack {
            Circle().fill(.regularMaterial)
            Circle().stroke(Color.routeAccent.opacity(0.5),lineWidth:2)
            Image(systemName:"arrow.up").font(.caption.bold()).offset(y:-42)
            Circle().fill(Color.routeAccent).frame(width:38,height:38).offset(offset)
        }
        .frame(width:112,height:112)
        .gesture(DragGesture(minimumDistance:0).onChanged { value in
            let x = value.location.x-56, y = value.location.y-56
            let scale = 36/max(36,hypot(x,y))
            offset = CGSize(width:x*scale,height:y*scale)
            desk.steer(x:x/36,y:y/36)
        }.onEnded { _ in
            offset = .zero
            desk.steer(x:0,y:0)
        })
        .accessibilityLabel("摇杆，向任意方向拖动")
        .disabled(desk.pins.isEmpty)
    }
}
