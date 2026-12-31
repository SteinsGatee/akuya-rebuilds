import Foundation
import RouteKit

private func near(_ a:Double, _ b:Double, _ tolerance:Double = 0.001) {
    precondition(abs(a-b) < tolerance,"\(a) differs from \(b)")
}

func testRuns() async throws {
    let zero = Date(timeIntervalSince1970:1_800_000_000)
    let first = try Waypoint("31.240000, 121.490000, 4")
    let second = try first.moved(metres:100,heading:90)
    let third = try second.moved(metres:100,heading:0)
    near(first.distance(to:second),100)
    near(first.heading(to:second),90)
    precondition(TravelPreset.pace(2) == "8:20 / km")
    reject(try Waypoint("45,182"))
    reject(try Waypoint("nan,0,1"))
    let stops = [first,second,third]
    var requests = 0
    let shape = try await TrackEditing.directions(stops:stops) { a,b in
        requests += 1
        return [a,try a.moved(metres:50,heading:a.heading(to:b)),b]
    }
    precondition(requests == 2 && shape.count == 5)
    near(shape[2].distance(to:second),0)
    let nearStart = try first.moved(metres:1,heading:12)
    precondition(TrackEditing.closeDrawing(stops+[nearStart]).last == first)
    precondition(TrackEditing.closeDrawing(stops+[second]).last == second)
    do {
        _ = try await TrackEditing.directions(stops:stops) { _,_ in [] }
        fatalError("empty directions accepted")
    } catch {}

    var settings = TestOptions()
    settings.startFraction = 0.25
    settings.speed = 2
    var half = try TestRun(points:stops,options:settings,epoch:zero)
    near(Waypoint(half.fix).distance(to:first),50)
    try half.play()
    try half.advance(by:10)
    near(half.distance,20)
    try half.pause()
    try half.advance(by:500)
    near(half.distance,20)
    near(half.fix.speed,0)
    try half.setSpeed(4)
    try half.play()
    try half.advance(by:500)
    precondition(half.finished && !half.playing)
    near(half.distance,150)
    near(half.elapsed,42.5)
    near(Waypoint(half.fix).distance(to:third),0)

    settings = TestOptions()
    settings.kind = .returnTrip
    settings.laps = 2
    settings.speed = 10
    var back = try TestRun(points:[first,second],options:settings,epoch:zero)
    try back.play()
    try back.advance(by:15)
    near(Waypoint(back.fix).distance(to:first),50)
    near(back.fix.course,270,0.01)
    try back.advance(by:100)
    precondition(back.finished && back.laps == 2)
    near(back.distance,400)
    near(back.elapsed,40)
    near(Waypoint(back.fix).distance(to:first),0)

    settings.kind = .loop
    settings.maxMetres = 55
    var loop = try TestRun(points:stops,options:settings,epoch:zero)
    near(loop.lapLength,200+third.distance(to:first))
    try loop.play()
    try loop.advance(by:1_000)
    near(loop.distance,55)
    near(loop.elapsed,5.5)
    precondition(loop.finished && loop.laps == 0)
    settings.maxMetres = nil
    var laps = try TestRun(points:stops,options:settings,epoch:zero)
    try laps.play()
    try laps.advance(by:1_000)
    precondition(laps.laps == 2 && laps.finished)
    near(laps.distance,2*laps.lapLength)
    near(Waypoint(laps.fix).distance(to:first),0)

    settings = TestOptions()
    settings.speed = 5
    settings.stopEvery = 25
    settings.stopSeconds = 2
    var lights = try TestRun(points:stops,options:settings,epoch:zero)
    try lights.play()
    try lights.advance(by:6)
    near(lights.waitLeft,1)
    near(lights.fix.speed,0)
    try lights.advance(by:3)
    near(lights.distance,35)
    settings.stopEvery = nil
    settings.slowTurns = true
    var corners = try TestRun(points:stops,options:settings)
    try corners.play()
    try corners.advance(by:19.5)
    precondition(corners.fix.speed < 5)
    reject(try corners.setSpeed(0))

    settings.mode = .stationary
    var stationary = try TestRun(points:[first],options:settings,epoch:zero)
    try stationary.play()
    try stationary.advance(by:10)
    near(stationary.distance,0)
    try stationary.relocate(third)
    precondition(Waypoint(stationary.fix) == third)
    settings.mode = .joystick
    settings.maxMetres = 75
    var rover = try TestRun(points:[first],options:settings,epoch:zero)
    try rover.steer(x:0.5,y:0,lock:false)
    try rover.play()
    try rover.advance(by:10)
    near(rover.fix.course,90)
    near(rover.distance,25)
    try rover.steer(x:0,y:0,lock:false)
    try rover.advance(by:5)
    near(rover.distance,25)
    try rover.steer(x:0,y:-1,lock:true)
    try rover.steer(x:0,y:0,lock:true)
    precondition(rover.cruising)
    try rover.advance(by:40)
    near(rover.fix.course,0)
    near(rover.distance,75)
    precondition(rover.finished)

    let decoded = try NMEA.decode(NMEA.encode(rover.fix))
    near(decoded.lat,rover.fix.lat,0.000001)
    near(decoded.lon,rover.fix.lon,0.000001)
    near(decoded.time.timeIntervalSince(rover.fix.time),0,0.011)
    reject(try NMEA.decode(NMEA.encode(rover.fix).replacingOccurrences(of:"GPGGA",with:"GNGGA")))
    print("Directions, drawing closure, arbitrary start, pace, return, lap/length limits, pause, turns, stops, joystick and NMEA verified")
}

func testStorage() throws {
    let track = try Route(gpx:Data(contentsOf:URL(fileURLWithPath:"examples/walk.gpx")))
    let exported = track.gpx(name:"A&B <1>")
    precondition(String(decoding:exported,as:UTF8.self).contains("A&amp;B &lt;1&gt;"))
    let imported = try Route(gpx:exported)
    precondition(imported.points == track.points)
    let xml = """
    <g:gpx xmlns:g="http://www.topografix.com/GPX/1/0" version="1.0">
      <g:rte><g:rtept lat="0" lon="0"/><g:rtept lat="0" lon="0.001"><g:ele>3</g:ele></g:rtept></g:rte>
    </g:gpx>
    """
    let generated = try Route(gpx:Data(xml.utf8),speedIfUntimed:2)
    near(generated.duration,55.5975,0.01)
    precondition(generated.points.last?.altitude == 3)
    reject(try Route(gpx:Data(xml.utf8)))
    let first = Waypoint(track.points[0])
    var library = RouteLibrary()
    var item = Bookmark(name:"纸厂",group:"城区",note:"Gate 3",points:[first])
    try library.save(item)
    try library.save(Bookmark(name:"河畔",group:"散步",points:track.points.map(Waypoint.init)))
    precondition(library.search("gate").count == 1)
    precondition(library.search("",group:"散步").first?.isRoute == true)
    item.note = "Gate 4"
    try library.save(item)
    precondition(library.items.count == 2 && library.items[0].note == "Gate 4")
    var restored = RouteLibrary()
    let data = try library.backup()
    let added = try restored.merge(data)
    let repeated = try restored.merge(data)
    precondition(added == 2 && repeated == 0 && restored.items == library.items)
    let invalid = Data(#"{"version":1,"items":[{"name":"bad","id":"33333333-3333-3333-3333-333333333333","points":[{"lat":123,"lon":10}],"group":"","note":""}]}"#.utf8)
    reject(try restored.merge(invalid))
    precondition(restored.items == library.items)
    let key = try restored.find(item.id.uuidString)
    precondition(key == item)
    restored.remove(id:item.id)
    precondition(restored.items.count == 1)
    let place = try RouteCommand(url: URL(string:"routecast://start?lat=31.24&lon=121.49&alt=4")!)
    precondition(place == .point(first))
    let route = try RouteCommand(url: URL(string:"routecast://route?point=0,0&point=1,2")!)
    let expected = try [Waypoint("0,0"),Waypoint("1,2")]
    precondition(route == .route(expected))
    reject(try RouteCommand(url:URL(string:"routecast://start?lat=200&lon=0")!))
    reject(try RouteCommand(url:URL(string:"https://example.com/start")!))
    print("Timed and untimed GPX, archive restore, deduplication, grouped search, edits and deep links verified")
}
