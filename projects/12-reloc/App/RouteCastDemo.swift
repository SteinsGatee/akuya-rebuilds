import SwiftUI
import UniformTypeIdentifiers
import RouteKit

@main
struct RouteCastDemo: App {
    var body: some Scene {
        WindowGroup {
            DeskHome()
                #if os(macOS)
                .frame(minWidth: 440, idealWidth: 710, minHeight: 590, idealHeight: 875)
                #endif
        }
    }
}

struct TrackDocument: View {
    @State private var playback: Playback?
    @State private var importing = false
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    Text("轨迹回放").font(.title.bold())
                    Spacer()
                    Button("示例", action: sample)
                    Button {
                        playback?.pause()
                        importing = true
                    } label: {
                        Label("导入 GPX", systemImage: "folder")
                    }
                    .buttonStyle(.bordered)
                }
                .disabled(loading)
                if loading {
                    ProgressView("读取轨迹…").frame(maxWidth: .infinity)
                } else if let player = Binding($playback) {
                    ReplayView(player: player, error: $error)
                }
            }
            .padding(20)
            .frame(maxWidth: 660)
            .frame(maxWidth: .infinity)
        }
        .tint(.routeAccent)
        .onAppear { if playback == nil { sample() } }
        .onDisappear { playback?.pause() }
        .fileImporter(isPresented: $importing,
                      allowedContentTypes: [UTType(filenameExtension: "gpx") ?? .xml, .xml]) { result in
            do { load(try result.get()) }
            catch { self.error = error.localizedDescription }
        }
        .alert("无法回放", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("知道了", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func sample() {
        guard let url = Bundle.main.url(forResource: "walk", withExtension: "gpx") else {
            error = "应用资源中缺少 walk.gpx"
            return
        }
        load(url)
    }

    private func load(_ url: URL) {
        playback?.pause()
        loading = true
        Task { @MainActor in
            defer { loading = false }
            do {
                playback = try await Task.detached(priority: .userInitiated) {
                    try Playback(url: url)
                }.value
            } catch {
                self.error = (error as? RouteError)?.description ?? error.localizedDescription
            }
        }
    }
}
