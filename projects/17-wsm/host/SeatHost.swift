import AppKit
import ApplicationServices
import Foundation
import ScreenCaptureKit

struct SeatError: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

struct AppEntry: Codable {
    let id: String
    let name: String
    let bundle: String
    let launch: Bool
    let control: Bool
}

struct Input: Decodable {
    let type: String
    let x: Double?
    let y: Double?
    let text: String?
    let key: String?
    let amount: Int?
    let shift: Bool?
    let command: Bool?
}

struct Request: Decodable {
    let op: String
    let id: String?
    let window: UInt32?
    let width: Int?
    let events: [Input]?
}

func send(_ fields: [String: Any], data: Data = Data()) throws {
    var packet = fields
    packet["bytes"] = data.count
    var header = try JSONSerialization.data(withJSONObject: packet)
    header.append(10)
    try FileHandle.standardOutput.write(contentsOf: header)
    if !data.isEmpty { try FileHandle.standardOutput.write(contentsOf: data) }
}

@MainActor
protocol Surface: AnyObject {
    var name: String { get }
    var canControl: Bool { get }
    func capture(width: Int, events: [Input]) async throws -> (CGImage, [String: Any])
}

// Offscreen AppKit fixture. Never enters the ScreenCaptureKit or CGEvent paths.
@MainActor
final class Sample: NSObject, Surface {
    let name = "Window Seat · Counter"
    let canControl = true
    let view = NSView(frame: NSRect(x: 0, y: 0, width: 560, height: 300))
    let counter = NSTextField(labelWithString: "0")
    let note = NSTextField(labelWithString: "Ready")
    let plus = NSButton(title: "+1", target: nil, action: nil)
    let minus = NSButton(title: "−1", target: nil, action: nil)
    var count = 0

    override init() {
        super.init()
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
        counter.font = .monospacedDigitSystemFont(ofSize: 68, weight: .bold)
        counter.alignment = .center
        counter.frame = CGRect(x: 30, y: 158, width: 500, height: 94)
        note.alignment = .center
        note.font = .systemFont(ofSize: 18)
        note.frame = CGRect(x: 30, y: 100, width: 500, height: 36)
        view.addSubview(counter)
        view.addSubview(note)
        for (i, button) in [minus, plus].enumerated() {
            button.frame = CGRect(x: 48 + 240*i, y: 26, width: 224, height: 52)
            button.bezelStyle = .regularSquare
            button.target = self
            button.action = #selector(click(_:))
            button.font = .systemFont(ofSize: 22, weight: .medium)
            view.addSubview(button)
        }
    }

    @objc private func click(_ button: NSButton) {
        count += button === plus ? 1 : -1
        counter.stringValue = String(count)
    }

    func capture(width: Int, events: [Input]) async throws -> (CGImage, [String: Any]) {
        var details: [String: Any] = [:]
        for event in events {
            switch event.type {
            case "down":
                let p = CGPoint(x: (event.x ?? -1)*560, y: (1-(event.y ?? -1))*300)
                for button in [minus, plus] where button.frame.contains(p) { button.performClick(nil) }
            case "text":
                note.stringValue = (note.stringValue == "Ready" ? "" : note.stringValue) + (event.text ?? "")
            case "key":
                if event.key == "Return" { plus.performClick(nil) }
                if event.key == "BackSpace" { note.stringValue = String(note.stringValue.dropLast()) }
            case "copy": details["selection"] = note.stringValue
            case "wheel":
                count += event.amount ?? 0
                counter.stringValue = String(count)
            default: break
            }
        }
        guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else {
            throw SeatError("无法创建 AppKit 画布")
        }
        view.cacheDisplay(in: view.bounds, to: bitmap)
        guard let image = bitmap.cgImage else { throw SeatError("AppKit 没有返回画面") }
        details["count"] = count
        return (image, details)
    }
}

@MainActor
final class WindowSurface: Surface {
    let entry: AppEntry
    let id: CGWindowID
    let pid: pid_t
    var name: String { entry.name }
    var canControl: Bool { entry.control && AXIsProcessTrusted() }
    private var selected: SCWindow
    private var checked = Date.distantPast
    private var leftDown = false

    init(_ entry: AppEntry, _ window: SCWindow) throws {
        guard let owner = window.owningApplication, owner.bundleIdentifier == entry.bundle else {
            throw SeatError("窗口所属应用不匹配")
        }
        self.entry = entry
        self.selected = window
        self.pid = owner.processID
        self.id = window.windowID
    }

    static func windows(_ entry: AppEntry) async throws -> [SCWindow] {
        guard CGPreflightScreenCaptureAccess() else {
            throw SeatError("请先在 Mac 上为窗口服务授予屏幕录制权限")
        }
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: false)
        return content.windows.filter {
            $0.owningApplication?.bundleIdentifier == entry.bundle &&
            $0.windowLayer == 0 && $0.frame.width >= 40 && $0.frame.height >= 24
        }
    }

    static func open(_ entry: AppEntry, windowID: UInt32?) async throws -> WindowSurface {
        var candidates = try await windows(entry)
        if candidates.isEmpty && entry.launch && windowID == nil {
            guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: entry.bundle)
            else { throw SeatError("这台 Mac 上没有安装指定应用") }
            _ = try await NSWorkspace.shared.openApplication(at: url, configuration: .init())
            for _ in 0..<40 {
                try await Task.sleep(for: .milliseconds(200))
                candidates = try await windows(entry)
                if !candidates.isEmpty { break }
            }
        }
        if windowID == nil && candidates.count > 1 {
            throw SeatError("有多个窗口，请先选择要连接的那一个")
        }
        guard let match = candidates.first(where: { windowID == nil || $0.windowID == windowID })
        else { throw SeatError("没有找到对应窗口，请在 Mac 上打开应用") }
        return try WindowSurface(entry, match)
    }

    private func attribute(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
        var result: CFTypeRef?
        guard AXUIElementCopyAttributeValue(item, name as CFString, &result) == .success else { return nil }
        return result
    }

    // An input request is bound to both the chosen pid and the focused window.
    // If a new document, dialog or another app gains focus, pause input.
    private func focusedApp() throws -> AXUIElement {
        guard canControl else { throw SeatError("当前连接只允许观看") }
        let app = AXUIElementCreateApplication(pid)
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let window = attribute(app, kAXFocusedWindowAttribute),
              CFGetTypeID(window) == AXUIElementGetTypeID() else {
            throw SeatError("请先将指定 Mac 窗口切换到前台")
        }
        let element = window as! AXUIElement
        var origin = CGPoint.zero, size = CGSize.zero
        guard let p = attribute(element,kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
              let s = attribute(element,kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
              AXValueGetValue(p as! AXValue, .cgPoint, &origin),
              AXValueGetValue(s as! AXValue, .cgSize, &size),
              abs(origin.x-selected.frame.minX) < 2, abs(origin.y-selected.frame.minY) < 2,
              abs(size.width-selected.frame.width) < 2, abs(size.height-selected.frame.height) < 2
        else { throw SeatError("前台窗口已改变，输入已暂停") }
        return app
    }

    private func position(_ event: Input) throws -> CGPoint {
        guard let x=event.x, let y=event.y, (0...1).contains(x), (0...1).contains(y)
        else { throw SeatError("坐标超出窗口") }
        let rect = selected.frame
        return CGPoint(x: rect.minX + x*(rect.width-1), y: rect.minY + y*(rect.height-1))
    }

    private func key(_ code: CGKeyCode, flags: CGEventFlags = [], text: String? = nil) throws {
        for down in [true, false] {
            guard let key = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
            else { throw SeatError("无法创建键盘事件") }
            key.flags = flags
            if let text {
                let units = Array(text.utf16)
                key.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            }
            key.postToPid(pid)
        }
    }

    private func input(_ event: Input, details: inout [String: Any]) throws {
        if event.type == "focus" && canControl {
            NSRunningApplication(processIdentifier: pid)?.activate(options: [])
            return
        }
        let app = try focusedApp()
        switch event.type {
        case "down", "up", "drag":
            let kind: CGEventType = event.type=="down" ? .leftMouseDown :
                event.type=="up" ? .leftMouseUp : .leftMouseDragged
            if !leftDown && event.type != "down" { return }
            let at = try position(event)
            guard let e = CGEvent(mouseEventSource: nil, mouseType: kind,
                                  mouseCursorPosition: at, mouseButton: .left)
            else { throw SeatError("无法创建鼠标事件") }
            e.setIntegerValueField(.mouseEventClickState, value: 1)
            e.postToPid(pid)
            leftDown = event.type != "up"
        case "wheel":
            let at = try position(event)
            let units = Int32(max(-20, min(20, event.amount ?? 0)))
            guard let e = CGEvent(scrollWheelEvent2Source: nil, units: .line,
                                  wheelCount: 1, wheel1: units, wheel2: 0, wheel3: 0)
            else { throw SeatError("无法创建滚轮事件") }
            e.location = at
            e.postToPid(pid)
        case "text":
            guard let text = event.text, text.utf16.count <= 2048 else {
                throw SeatError("一次最多输入 2048 个 UTF-16 单元")
            }
            for character in text { try key(0, text: String(character)) }
        case "key":
            let keys: [String: CGKeyCode] = [
                "Return":36, "Tab":48, "Escape":53, "BackSpace":51, "Delete":117,
                "Left":123, "Right":124, "Up":126, "Down":125, "Home":115, "End":119,
                "Prior":116, "Next":121, "a":0, "s":1, "z":6, "f":3, "n":45
            ]
            guard let code=keys[event.key ?? ""] else { throw SeatError("不支持这个快捷键") }
            var flags: CGEventFlags = []
            if event.shift == true { flags.insert(.maskShift) }
            if event.command == true { flags.insert(.maskCommand) }
            try key(code, flags: flags)
        case "copy":
            guard let focus=attribute(app,kAXFocusedUIElementAttribute),
                  CFGetTypeID(focus) == AXUIElementGetTypeID() else { throw SeatError("未选中文字") }
            let element = focus as! AXUIElement
            guard attribute(element,kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
                  let value=attribute(element,kAXSelectedTextAttribute) as? String, !value.isEmpty
            else { throw SeatError("当前控件没有可复制的选中文字") }
            details["selection"] = String(value.prefix(2048))
        default:
            throw SeatError("未知输入类型")
        }
    }

    func capture(width: Int, events: [Input]) async throws -> (CGImage, [String: Any]) {
        if !events.isEmpty || Date().timeIntervalSince(checked) > 0.75 {
            let windows = try await Self.windows(entry)
            guard let current = windows.first(where: {
                $0.windowID == id && $0.owningApplication?.processID == pid
            }) else { throw SeatError("所选窗口已关闭") }
            selected = current
            checked = Date()
        }
        var details: [String: Any] = [:]
        do {
            for event in events { try input(event, details: &details) }
        } catch {
            details["notice"] = String(describing: error)
        }
        let filter = SCContentFilter(desktopIndependentWindow: selected)
        let config = SCStreamConfiguration()
        let bounds = selected.frame
        let scale = min(CGFloat(filter.pointPixelScale), CGFloat(width)/bounds.width, 1440/bounds.height)
        config.width = max(1, Int((bounds.width*scale).rounded()))
        config.height = max(1, Int((bounds.height*scale).rounded()))
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.preservesAspectRatio = true
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        return (image, details)
    }
}

@main @MainActor
struct SeatHost {
    static func run() async throws {
        let sample = CommandLine.arguments.dropFirst().first == "--sample"
        let apps: [AppEntry]
        if sample {
            apps = [AppEntry(id: "counter", name: "Window Seat · Counter",
                             bundle: "example", launch: false, control: true)]
        } else {
            let path = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".config/window-seat/apps.json")
            apps = try JSONDecoder().decode([AppEntry].self, from: Data(contentsOf: path))
        }
        _ = NSApplication.shared.setActivationPolicy(.prohibited)
        var surface: (any Surface)?
        var previous = Data()
        while let line = readLine() {
            let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
            switch request.op {
            case "list":
                try send(["apps":apps.map { ["id":$0.id,"name":$0.name] }])
            case "windows", "open":
                guard let entry = apps.first(where: { $0.id == request.id }) else {
                    throw SeatError("应用未列入 Mac 的共享清单")
                }
                if request.op == "windows" {
                    if sample { try send(["windows":[]]); continue }
                    let windows = try await WindowSurface.windows(entry)
                    let items: [[String: Any]] = windows.map {
                        ["id":$0.windowID, "name":$0.title ?? entry.name]
                    }
                    try send(["windows":items])
                    continue
                }
                if sample { surface = Sample() }
                else { surface = try await WindowSurface.open(entry, windowID: request.window) }
                previous.removeAll()
                try send(["name":surface!.name, "control":surface!.canControl])
            case "frame":
                guard let surface else { throw SeatError("尚未打开应用") }
                let events = request.events ?? []
                guard events.count <= 128 else { throw SeatError("输入队列过长") }
                let width = min(1920, max(320, request.width ?? 960))
                let (image, info) = try await surface.capture(width: width, events: events)
                let data = try autoreleasepool { () throws -> Data in
                    guard let bytes = NSBitmapImageRep(cgImage: image)
                        .representation(using: .jpeg, properties: [.compressionFactor:0.82])
                    else { throw SeatError("窗口编码失败") }
                    return bytes
                }
                var response = info
                response["width"] = image.width
                response["height"] = image.height
                response["format"] = "jpeg"
                try send(response, data: previous == data ? Data() : data)
                previous = data
            case "close":
                return
            default:
                throw SeatError("未知窗口命令")
            }
        }
    }

    static func main() async {
        do { try await run() }
        catch {
            try? send(["error": String(describing: error)])
            exit(1)
        }
    }
}
