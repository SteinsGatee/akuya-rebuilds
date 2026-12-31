import Foundation
import RouteKit

@main struct WorkspaceChecks {
    @MainActor static func main() throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:home) }
        let store = home.appendingPathComponent("bookmarks.json")
        let desk = Workspace(store:store)
        let a = try Waypoint("31.24,121.49,1")
        let b = try a.moved(metres:100,heading:90)
        let c = try b.moved(metres:100,heading:0)
        desk.add(a); desk.add(c); desk.add(b)
        desk.reorder(2,by:-1)
        precondition(desk.pins == [a,b,c])
        desk.useRoad([b,c],for:[b,c])
        precondition(desk.road == nil)
        desk.useRoad([a,b,c],for:desk.pins)
        precondition(desk.road != nil)
        desk.edit(1,point:b)
        precondition(desk.road == nil)
        desk.name = "沿河"
        desk.note = "test-only"
        desk.group = "回归"
        try desk.save()
        precondition(desk.library.items.count == 1)
        let restored = Workspace(store:store)
        precondition(restored.library.items.first?.points == [a,b,c])
        try restored.handle(.favorite("沿河"))
        precondition(restored.run?.playing == true)
        try restored.handle(.pause)
        precondition(restored.run?.playing == false)
        try restored.handle(.stop)
        precondition(restored.run == nil)
        desk.setSpeed(2)
        try desk.start(time:100,date:Date(timeIntervalSince1970:1_800_000_000))
        try desk.tick(101)
        desk.setSpeed(4)
        try desk.tick(102)
        precondition(desk.recording.count == 3 && desk.run?.distance == 6)
        desk.pause()
        try desk.tick(400)
        precondition(desk.run?.distance == 6)
        try desk.start(time:400)
        try desk.tick(401)
        precondition(desk.run?.distance == 10)
        let last = try NMEA.decode(desk.packets[0])
        precondition(abs(last.speed-4) < 0.01)
        desk.stop()
        try desk.handle(.point(a))
        desk.add(c)
        precondition(desk.run?.fix.lat == c.lat && desk.run?.fix.speed == 0)
        desk.stop()
        desk.setMode(.joystick)
        desk.locked = true
        desk.steer(x:1,y:0)
        desk.steer(x:0,y:0)
        precondition(desk.run?.cruising == true)
        desk.stop()
        desk.setMode(.route)
        desk.clear()
        desk.drawing = true
        for p in [a,b,c] { desk.draw(p,ended:false) }
        desk.draw(try a.moved(metres:2,heading:0),ended:true)
        precondition(desk.pins.count == 4 && desk.pins.last == a)
        try desk.merge(restored.library.backup())
        precondition(desk.library.items.count == 1)
        let demo = try Data(contentsOf:URL(fileURLWithPath:"examples/library.json"))
        try desk.merge(demo)
        try desk.merge(demo)
        precondition(desk.library.search("",group:"离线回归").count == 2)
        try desk.handle(.favorite("虚构四边路线"))
        precondition(desk.run?.playing == true && desk.pins.count == 4)
        desk.stop()
        desk.port = "0"
        do { try desk.setUDP(true); fatalError("invalid port accepted") } catch {}
        print("Workspace editing, storage, deep link actions, simulated packets, hot updates and drawn tracks verified")
    }
}
