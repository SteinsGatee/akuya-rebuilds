import Foundation

public enum TravelPreset: String, CaseIterable, Codable, Sendable {
    case walk, run, bicycle, car
    public var title: String {
        switch self { case .walk: return "步行"; case .run: return "跑步"; case .bicycle: return "骑行"; case .car: return "驾车" }
    }
    public var metresPerSecond: Double {
        switch self { case .walk: return 1.4; case .run: return 3; case .bicycle: return 5.5; case .car: return 13.9 }
    }
    public static func pace(_ speed: Double) -> String {
        guard speed.isFinite, speed > 0.0001 else { return "—" }
        let seconds = Int((1000 / speed).rounded())
        return String(format:"%d:%02d / km",seconds/60,seconds%60)
    }
}

public enum CourseKind: String, CaseIterable, Codable, Sendable {
    case once, returnTrip, loop
    public var title: String {
        switch self { case .once: return "单次"; case .returnTrip: return "折返"; case .loop: return "闭环" }
    }
}

public enum TestMode: String, CaseIterable, Codable, Sendable {
    case route, stationary, joystick
    public var title: String {
        switch self { case .route: return "路线"; case .stationary: return "定点"; case .joystick: return "摇杆" }
    }
}

public struct TestOptions: Sendable {
    public var mode: TestMode = .route
    public var kind: CourseKind = .once
    public var speed: Double = TravelPreset.walk.metresPerSecond
    public var startFraction: Double = 0
    public var maxMetres: Double?
    public var laps: Int?
    public var slowTurns = false
    /// A deterministic test of a stop at a crosswalk. Disabled unless set explicitly.
    public var stopEvery: Double?
    public var stopSeconds: Double = 3
    public init() {}
}

private struct Course: Sendable {
    let route: Route
    var metres: Double { route.duration }
    let marks: [Double]

    init(points: [Waypoint], kind: CourseKind) throws {
        var shape = [Waypoint]()
        for p in points where shape.last.map({ $0.distance(to:p) > 0.01 }) ?? true { shape.append(p) }
        guard shape.count >= 2 else { throw RouteError("路线至少需要两个不同的点") }
        switch kind {
        case .once: break
        case .returnTrip: shape += shape.dropLast().reversed()
        case .loop:
            if shape.last!.distance(to: shape[0]) > 0.01 { shape.append(shape[0]) }
        }
        // One second per metre lets Route's binary search interpolate by distance.
        let zero = Date(timeIntervalSinceReferenceDate:0)
        route = try Route(waypoints:shape, speed:1, start:zero)
        marks = route.points.map { $0.time.timeIntervalSince(zero) }
    }

    func speedFactor(at position: Double) -> Double {
        var lo=0, hi=marks.count
        while lo < hi {
            let i = (lo+hi)/2
            if marks[i] <= position { lo = i+1 } else { hi = i }
        }
        guard lo > 0, lo+1 < marks.count, marks[lo]-position < 8 else { return 1 }
        let a = Waypoint(route.points[lo-1]), b = Waypoint(route.points[lo]), c = Waypoint(route.points[lo+1])
        let turn = abs((a.heading(to:b) - b.heading(to:c)).remainder(dividingBy:360))
        return 1 - min(0.55,turn / 240) * (1 - (marks[lo]-position)/8)
    }
}

/// A deterministic clock for tests and the SwiftUI runner. No system-wide location hooks.
public struct TestRun: Sendable {
    private let course: Course?
    private let epoch: Date
    private let offset: Double
    private let limit: Double?
    private var nextStop: Double?
    private var stick = 0.0
    private var heading = 0.0
    private var point: Waypoint
    public private(set) var options: TestOptions
    public private(set) var elapsed = 0.0
    public private(set) var distance = 0.0
    public private(set) var waitLeft = 0.0
    public private(set) var playing = false
    public private(set) var finished = false
    public private(set) var cruising = false
    public private(set) var fix: Fix

    public var lapLength: Double { course?.metres ?? 0 }
    public var laps: Int {
        guard let course else { return 0 }
        return Int(floor((offset+distance+1e-8)/course.metres))
    }
    public var fraction: Double {
        guard let course else { return 0 }
        if finished && abs(offset+distance-Double(laps)*course.metres) < 1e-6 { return 1 }
        return (offset+distance).truncatingRemainder(dividingBy:course.metres)/course.metres
    }

    public init(points: [Waypoint], options: TestOptions, epoch: Date = Date()) throws {
        guard let first = points.first else { throw RouteError("请先选择一个位置") }
        guard (0.1...120).contains(options.speed), (0..<1).contains(options.startFraction),
              options.maxMetres.map({ $0.isFinite && $0 > 0 }) ?? true,
              options.laps.map({ $0 > 0 }) ?? true,
              options.stopEvery.map({ $0.isFinite && $0 >= 1 }) ?? true,
              options.stopSeconds > 0 && options.stopSeconds.isFinite else { throw RouteError("请检查速度、进度或停止目标") }
        self.epoch = epoch
        self.options = options
        if options.mode == .route {
            let curve = try Course(points:points,kind:options.kind)
            course = curve
            let start = curve.metres * options.startFraction
            offset = start
            point = Waypoint(try curve.route.at(start))
            let count = options.kind == .once ? 1 : options.laps
            let atFinish = count.map { curve.metres * Double($0) - start }
            limit = [atFinish,options.maxMetres].compactMap { $0 }.min()
            nextStop = options.stopEvery
        } else {
            course = nil
            offset = 0
            point = first
            limit = options.mode == .joystick ? options.maxMetres : nil
        }
        fix = try Fix(lat:point.lat,lon:point.lon,altitude:point.altitude,time:epoch)
        try update()
    }

    public mutating func play() throws {
        guard !finished else { return }
        playing = true
        try update()
    }

    public mutating func pause() throws {
        playing = false
        try update()
    }

    public mutating func setSpeed(_ speed:Double) throws {
        guard (0.1...120).contains(speed) else { throw RouteError("速度范围为 0.1 到 120 米/秒") }
        options.speed = speed
        try update()
    }

    public mutating func relocate(_ target: Waypoint) throws {
        guard options.mode != .route else { throw RouteError("路线运行中，请先停止再调整路线") }
        point = target
        try update()
    }

    /// x increases to the right, y increases downwards. Release either stops or keeps the locked course.
    public mutating func steer(x: Double, y: Double, lock: Bool) throws {
        guard options.mode == .joystick, x.isFinite, y.isFinite else { throw RouteError("当前不在摇杆模式") }
        let amount = min(1,hypot(x,y))
        if amount > 0.04 {
            heading = (atan2(x,-y)*180 / .pi + 360).truncatingRemainder(dividingBy:360)
            stick = amount
        } else if !lock {
            stick = 0
        }
        cruising = lock && stick > 0
        try update()
    }

    private var velocity: Double {
        if !playing || finished || waitLeft > 0 || options.mode == .stationary { return 0 }
        if options.mode == .joystick { return options.speed * stick }
        if let course,options.slowTurns { return options.speed * course.speedFactor(at:fraction*course.metres) }
        return options.speed
    }

    private mutating func update() throws {
        if let course {
            let location = try course.route.at(min(course.metres,fraction*course.metres))
            point = Waypoint(location)
            heading = location.course
        }
        fix = try Fix(lat:point.lat,lon:point.lon,altitude:point.altitude,time:epoch.addingTimeInterval(elapsed),
                      speed:velocity,course:heading)
    }

    public mutating func advance(by seconds: Double) throws {
        guard seconds.isFinite, seconds >= 0 else { throw RouteError("时间增量应为非负数") }
        guard playing, !finished else { return }
        var remaining = seconds
        while remaining > 1e-9 && !finished {
            if waitLeft > 0 {
                let pause = min(remaining,waitLeft)
                waitLeft -= pause
                elapsed += pause
                remaining -= pause
                continue
            }
            let speed = velocity
            if speed == 0 { elapsed += remaining; break }
            let block = options.slowTurns && course != nil ? min(remaining,0.2) : remaining
            var metres = block * speed
            if let nextStop { metres = min(metres,max(0,nextStop-distance)) }
            if let limit { metres = min(metres,max(0,limit-distance)) }
            let time = metres / speed
            if options.mode == .joystick { point = try point.moved(metres:metres,heading:heading) }
            distance += metres
            elapsed += time
            remaining -= time
            if let limit, limit - distance < 1e-8 {
                distance = limit
                playing = false
                finished = true
            } else if let stop = nextStop, stop-distance < 1e-8 {
                waitLeft = options.stopSeconds
                nextStop = stop + options.stopEvery!
            }
        }
        try update()
    }
}
