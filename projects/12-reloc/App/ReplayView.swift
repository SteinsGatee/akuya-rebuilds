import SwiftUI
import RouteKit

extension Color {
    static let routeAccent = Color(red: 0.02, green: 0.49, blue: 0.41)
}

struct ReplayView: View {
    @Binding var player: Playback
    @Binding var error: String?
    @Environment(\.scenePhase) private var phase
    @State private var resumeAfterScrub = false
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Text(player.name).lineLimit(1).truncationMode(.middle)
                Spacer()
                Text("\(player.route.points.count) 个点")
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)

            TrackPlot(projection: player.projection, fix: player.fix)
            HStack(alignment: .top, spacing: 8) {
                metric("速度", String(format: "%.2f m/s", player.fix.speed))
                metric("方向", player.heading)
                metric("海拔", String(format: "%.1f m", player.fix.altitude))
            }

            VStack(spacing: 4) {
                Slider(value: Binding(get: { player.elapsed }, set: { seconds in
                    update { try $0.seek(seconds) }
                }), in: 0...(player.route.duration > 0 ? player.route.duration : 1),
                       onEditingChanged: scrub)
                .disabled(player.route.duration == 0)
                .accessibilityLabel("回放进度")
                .accessibilityValue(Playback.clock(player.elapsed))

                HStack {
                    Text(Playback.clock(player.elapsed))
                    Spacer()
                    Text(Playback.clock(player.route.duration)).foregroundStyle(.secondary)
                }
                .font(.caption.monospacedDigit())
            }

            HStack(spacing: 9) {
                Button {
                    player.pause()
                    update { try $0.seek(0) }
                } label: {
                    Image(systemName: "backward.end.fill").frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("回到起点")
                Button {
                    if player.playing { player.pause() }
                    else { update { try $0.play(now: now) } }
                } label: {
                    Image(systemName: player.playing ? "pause.fill" : player.atEnd ? "arrow.counterclockwise" : "play.fill")
                        .foregroundStyle(.white).frame(width: 48, height: 48)
                        .background(Color.routeAccent, in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(player.route.duration == 0)
                .keyboardShortcut(.space, modifiers: [])
                .accessibilityLabel(player.playing ? "暂停" : player.atEnd ? "重新播放" : "播放")

                HStack(spacing: 0) {
                    ForEach([0.5, 1, 2, 5] as [Double], id: \.self) { speed in
                        let selected = player.rate == speed
                        Button {
                            update { try $0.changeRate(speed, now: now) }
                        } label: {
                            Text(String(format: "%g×", speed))
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(selected ? Color.white : .primary)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(selected ? Color.routeAccent : .clear, in: Capsule())
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(String(format: "%g 倍速", speed))
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .background(.secondary.opacity(0.08), in: Capsule())
            }
            Divider()
            VStack(alignment: .leading, spacing: 8) {
                Text("当前模拟位置").font(.subheadline.bold())
                Text(player.position).font(.body.monospacedDigit())
                Text(player.fix.time.formatted(.iso8601))
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("NMEA · RMC / GGA").font(.subheadline.bold())
                Text(verbatim: NMEA.encode(player.fix).trimmingCharacters(in: .newlines))
                    .font(.system(.caption, design: .monospaced))
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .task(id: player.playing) {
            guard player.playing else { return }
            do {
                while !Task.isCancelled && player.playing {
                    try await Task.sleep(for: .milliseconds(50))
                    update { try $0.advance(now: now) }
                }
            } catch is CancellationError {
                // SwiftUI cancels the clock as soon as playback pauses.
            } catch {
                player.pause()
                self.error = String(describing: error)
            }
        }
        .onChange(of: phase) { value in
            if value != .active {
                player.pause()
                resumeAfterScrub = false
            }
        }
    }

    private func metric(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.headline.monospacedDigit()).minimumScaleFactor(0.75).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func scrub(_ editing: Bool) {
        if editing {
            resumeAfterScrub = player.playing
            player.pause()
        } else if resumeAfterScrub {
            resumeAfterScrub = false
            if !player.atEnd { update { try $0.play(now: now) } }
        }
    }

    private func update(_ action: (inout Playback) throws -> Void) {
        do { try action(&player) }
        catch {
            player.pause()
            self.error = String(describing: error)
        }
    }
}

private struct TrackPlot: View {
    let projection: Projection
    let fix: Fix

    var body: some View {
        Canvas { context, size in
            let rect = CGRect(origin: .zero, size: size)
            let transform = projection.transform(in: rect.insetBy(dx: 32, dy: 32))
            let mint = Color(red: 0.34, green: 0.94, blue: 0.76)
            var grid = Path()
            for x in stride(from: 0, to: size.width, by: 27) {
                grid.move(to: CGPoint(x: x, y: 0))
                grid.addLine(to: CGPoint(x: x, y: size.height))
            }
            for y in stride(from: 0, to: size.height, by: 27) {
                grid.move(to: CGPoint(x: 0, y: y))
                grid.addLine(to: CGPoint(x: size.width, y: y))
            }
            context.stroke(grid, with: .color(.white.opacity(0.08)), lineWidth: 1)
            var line = Path()
            line.addLines(projection.points)
            context.stroke(line.applying(transform), with: .color(mint),
                           style: StrokeStyle(lineWidth: 5, lineCap: .round, lineJoin: .round))
            for point in [projection.points.first!, projection.points.last!] {
                let p = point.applying(transform)
                let mark = Path(ellipseIn: CGRect(x: p.x - 5, y: p.y - 5, width: 10, height: 10))
                context.fill(mark, with: .color(.white))
            }
            let marker = projection.point(for: fix).applying(transform)
            context.translateBy(x: marker.x, y: marker.y)
            context.rotate(by: .degrees(fix.course))
            context.fill(Path(ellipseIn: CGRect(x: -19, y: -19, width: 38, height: 38)),
                         with: .color(mint.opacity(0.25)))
            var pin = Path()
            if fix.speed > 0 {
                pin.addLines([CGPoint(x: 0, y: -15), CGPoint(x: 11, y: 10),
                              CGPoint(x: 0, y: 6), CGPoint(x: -11, y: 10)])
                pin.closeSubpath()
            } else {
                pin.addEllipse(in: CGRect(x: -8, y: -8, width: 16, height: 16))
            }
            context.fill(pin, with: .color(.white))
            context.stroke(pin, with: .color(.black.opacity(0.45)), lineWidth: 1.5)
        }
        .frame(height: 220)
        .background(Color(red: 0.06, green: 0.17, blue: 0.20))
        .overlay(alignment: .topTrailing) {
            Label("北", systemImage: "arrow.up").foregroundStyle(.white)
                .font(.caption.bold()).padding(14)
        }
        .clipShape(RoundedRectangle(cornerRadius: 18))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("离线路线，白色标记为模拟位置，箭头指向行进方向")
    }
}
