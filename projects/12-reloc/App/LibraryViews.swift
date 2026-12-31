import SwiftUI
import MapKit
import RouteKit

struct SaveForm: View {
    @ObservedObject var desk: Workspace
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var group = ""
    @State private var note = ""
    @State private var problem = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("保存 \(desk.effective.count) 个位置") {
                    TextField("名称",text:$name)
                    TextField("分组",text:$group)
                    if !desk.library.groups.isEmpty {
                        Menu("选择已有分组") {
                            ForEach(desk.library.groups,id:\.self) { item in Button(item) { group = item } }
                        }
                    }
                    TextField("备注",text:$note,axis:.vertical)
                }
                if !problem.isEmpty { Text(problem).foregroundStyle(.red) }
                HStack {
                    Button("取消",role:.cancel) { dismiss() }
                    Spacer()
                    if desk.editing != nil { Button("另存为") { save(copy:true) } }
                    Button("保存") { save(copy:false) }
                        .buttonStyle(.borderedProminent)
                        .disabled(name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                }
            }
            .formStyle(.grouped)
            .navigationTitle("保存收藏")
        }
        #if os(macOS)
        .frame(minWidth:380,minHeight:360)
        #endif
        .onAppear { name = desk.name; group = desk.group; note = desk.note }
    }

    private func save(copy: Bool) {
        desk.name = name
        desk.group = group
        desk.note = note
        do { try desk.save(copy:copy); dismiss() }
        catch { problem = error.localizedDescription }
    }
}

struct LibraryView: View {
    @ObservedObject var desk: Workspace
    @EnvironmentObject private var files: Transfers
    @State private var query = ""
    @State private var group = ""
    @State private var removing: Bookmark?

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16) {
                HStack {
                    Text("收藏").font(.title.bold())
                    Spacer()
                    Button("合并备份") { files.pick(backup:true) }
                    Button("导出 JSON") {
                        desk.attempt { files.save(try desk.library.backup(),as:"RouteCast.json",type:.json) }
                    }
                }
                HStack {
                    TextField("搜索名称、分组或备注",text:$query)
                        .textFieldStyle(.roundedBorder)
                    Picker("分组",selection:$group) {
                        Text("全部").tag("")
                        ForEach(desk.library.groups,id:\.self) { Text($0).tag($0) }
                    }.labelsHidden().pickerStyle(.menu)
                }
                Text(desk.message).font(.caption).foregroundStyle(.secondary)
                let items = desk.library.search(query,group:group)
                if items.isEmpty {
                    Label(desk.library.items.isEmpty ? "在规划页点书签，保存地点或路线。" : "没有匹配的收藏。",systemImage:"bookmark")
                        .foregroundStyle(.secondary).padding(.vertical,36)
                }
                ForEach(items) { item in
                    VStack(alignment:.leading,spacing:9) {
                        HStack {
                            Label(item.name,systemImage:item.isRoute ? "point.topleft.down.curvedto.point.bottomright.up" : "mappin")
                                .font(.headline)
                            Spacer()
                            if !item.group.isEmpty { Text(item.group).font(.caption).foregroundStyle(.secondary) }
                        }
                        if !item.note.isEmpty { Text(item.note).font(.subheadline) }
                        Text("\(item.points.count) 个点  ·  \(item.points[0].text)").font(.caption.monospacedDigit())
                        Text(verbatim:"routecast://favorite?id="+item.id.uuidString)
                            .font(.caption2.monospaced()).foregroundStyle(.secondary).textSelection(.enabled)
                        HStack {
                            Button("载入编辑") { desk.load(item) }.disabled(desk.inProgress)
                            Button("开始测试") { desk.attempt { try desk.handle(.favorite(item.id.uuidString)) } }
                                .buttonStyle(.borderedProminent)
                                .disabled(desk.inProgress)
                            Spacer()
                            Button(role:.destructive) { removing = item } label: { Image(systemName:"trash") }
                                .accessibilityLabel("删除收藏")
                        }.buttonStyle(.bordered)
                    }
                    .padding(16)
                    .background(.secondary.opacity(0.08),in:RoundedRectangle(cornerRadius:16))
                }
            }
            .padding(18)
            .frame(maxWidth:720)
            .frame(maxWidth:.infinity)
        }
        .confirmationDialog("删除这个收藏？",isPresented:Binding(get:{removing != nil},set:{if !$0 {removing=nil}}),
                            presenting:removing) { selected in
            Button("删除 \(selected.name)",role:.destructive) {
                desk.attempt { try desk.removeBookmark(selected.id) }
                if !desk.library.groups.contains(group) { group = "" }
            }
        }
    }
}

struct PacketView: View {
    @ObservedObject var desk: Workspace
    @EnvironmentObject private var files: Transfers
    @StateObject private var probe = PositionProbe()
    @State private var sample = ""
    @State private var decoded = ""

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:16) {
                HStack {
                    Text("实测与报文").font(.title.bold())
                    Spacer()
                    if desk.run?.playing == true { Button("暂停") { desk.pause() } }
                    if desk.run != nil { Button("停止") { desk.stop() } }
                }
                if let fix = desk.run?.fix {
                    Text("测试流").font(.headline)
                    Text(verbatim:Waypoint(fix).text).font(.body.monospacedDigit()).textSelection(.enabled)
                    Text(String(format:"%.2f m/s　·　%.1f°　·　海拔 %.1f m",fix.speed,fix.course,fix.altitude)).font(.subheadline)
                    packet(NMEA.encode(fix))
                } else {
                    Text("从规划页开始测试后，这里会显示每一帧的位置与方向。").foregroundStyle(.secondary)
                }
                Divider()
                Text("设备位置对照").font(.headline)
                Text("只在点按时读取一次。对照点不会写入轨迹、收藏或回环报文。")
                    .font(.caption).foregroundStyle(.secondary)
                Button("读取一次设备位置") { probe.request() }.buttonStyle(.bordered)
                if let status = probe.message { Text(status).font(.caption) }
                if let position = probe.measured {
                    Text(String(format:"%.6f, %.6f　± %.0f m",position.coordinate.latitude,position.coordinate.longitude,
                                position.horizontalAccuracy)).font(.caption.monospacedDigit())
                    if let target=desk.latest {
                        let distance = position.distance(from:CLLocation(latitude:target.lat,longitude:target.lon))
                        Text(String(format:"距测试点 %.2f km%@",distance/1000,distance>15_000 ? "，超过 15 公里" : ""))
                            .foregroundStyle(distance>15_000 ? Color.orange : .primary)
                    }
                }
                Divider()
                Text("NMEA 回环输出").font(.headline)
                HStack {
                    Text("127.0.0.1").font(.body.monospaced())
                    TextField("端口",text:$desk.port).textFieldStyle(.roundedBorder)
                        .disabled(desk.connected)
                    Toggle("UDP",isOn:Binding(get:{desk.connected},set:{active in
                        desk.attempt { try desk.setUDP(active) }
                    })).fixedSize()
                }
                Text("启用后，测试运行时约每秒发送一对标明模拟状态的 RMC、GGA。请先启动本机接收器。")
                    .font(.caption).foregroundStyle(.secondary)
                HStack {
                    Button("导出实测 GPX",action:exportHistory)
                    Button("导出 NMEA") {
                        let data = desk.recording.map(NMEA.encode).joined()
                        files.save(Data(data.utf8),as:"RouteCast-NMEA.txt",type:.plainText)
                    }
                }
                .disabled(desk.recording.isEmpty).buttonStyle(.bordered)
                DisclosureGroup("核对一组报文") {
                    TextEditor(text:$sample).font(.system(.caption,design:.monospaced))
                        .frame(minHeight:100).overlay(RoundedRectangle(cornerRadius:8).stroke(.secondary.opacity(0.5)))
                    HStack {
                        Button("填入最新一组") { sample = desk.packets.first ?? "" }.disabled(desk.packets.isEmpty)
                        Button("校验与还原") {
                            do { decoded = try Waypoint(NMEA.decode(sample)).text }
                            catch { decoded = error.localizedDescription }
                        }
                    }
                    Text(decoded).textSelection(.enabled)
                }
                Text("最近 \(desk.packets.count) 组　·　累计 \(desk.recording.count) 个点").font(.headline)
                LazyVStack(spacing:10) {
                    ForEach(Array(desk.packets.enumerated()),id:\.offset) { _,pair in packet(pair) }
                }
            }
            .padding(18)
            .frame(maxWidth:720)
            .frame(maxWidth:.infinity)
        }
    }

    private func packet(_ pair:String) -> some View {
        Text(verbatim:pair.trimmingCharacters(in:.newlines)).font(.system(.caption,design:.monospaced))
            .textSelection(.enabled).fixedSize(horizontal:false,vertical:true).lineSpacing(3)
            .padding(12).frame(maxWidth:.infinity,alignment:.leading)
            .background(.secondary.opacity(0.08),in:RoundedRectangle(cornerRadius:12))
    }

    private func exportHistory() {
        desk.attempt {
            let route = try Route(desk.recording)
            files.save(route.gpx(name:"RouteCast 回放"),as:"Test-Run.gpx",type:ExportDocument.gpx)
        }
    }
}
