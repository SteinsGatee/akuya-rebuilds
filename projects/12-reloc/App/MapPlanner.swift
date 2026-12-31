import SwiftUI
import MapKit
import CoreLocation
import RouteKit

#if os(macOS)
typealias MapHost = NSViewRepresentable
typealias MapTap = NSClickGestureRecognizer
typealias MapPan = NSPanGestureRecognizer
#else
typealias MapHost = UIViewRepresentable
typealias MapTap = UITapGestureRecognizer
typealias MapPan = UIPanGestureRecognizer
#endif

extension Waypoint {
    var coordinate: CLLocationCoordinate2D { .init(latitude:lat,longitude:lon) }
    var place: MKMapItem {
        if #available(iOS 26, macOS 26, *) {
            return MKMapItem(location:CLLocation(latitude:lat,longitude:lon),address:nil)
        }
        return MKMapItem(placemark: MKPlacemark(coordinate:coordinate))
    }

    init(_ position: CLLocationCoordinate2D, altitude:Double = 0) throws {
        try self.init(lat:position.latitude,lon:position.longitude,altitude:altitude)
    }
}

@MainActor
final class SearchDesk: NSObject, ObservableObject, MKLocalSearchCompleterDelegate {
    @Published var query = "" {
        didSet {
            if query.isEmpty { completer.cancel(); results = [] }
            else { completer.queryFragment = query }
        }
    }
    @Published private(set) var results = [MKLocalSearchCompletion]()
    @Published var working = false
    @Published var error: String?
    let completer = MKLocalSearchCompleter()

    override init() {
        super.init()
        completer.resultTypes = [.address,.pointOfInterest]
        completer.delegate = self
    }

    nonisolated func completerDidUpdateResults(_ sender: MKLocalSearchCompleter) {
        Task { @MainActor [weak self] in
            guard let self, !self.query.isEmpty else { return }
            self.results = Array(self.completer.results.prefix(5))
        }
    }

    nonisolated func completer(_ completer: MKLocalSearchCompleter, didFailWithError error: Error) {
        Task { @MainActor [weak self] in self?.error = error.localizedDescription }
    }

    func resolve(_ item:MKLocalSearchCompletion) async throws -> Waypoint {
        let request = MKLocalSearch.Request(completion:item)
        request.region = completer.region
        let page = try await MKLocalSearch(request:request).start()
        guard let match = page.mapItems.first else { throw RouteError("未找到该地点") }
        let position: CLLocationCoordinate2D
        if #available(iOS 26, macOS 26, *) { position = match.location.coordinate }
        else { position = match.placemark.coordinate }
        return try Waypoint(position)
    }

    static func address(_ point:Waypoint) async throws -> String {
        let location = CLLocation(latitude:point.lat,longitude:point.lon)
        if #available(iOS 26, macOS 26, *) {
            if let request = MKReverseGeocodingRequest(location:location),
               let result = try await request.mapItems.first {
                if let line = result.address?.fullAddress { return line }
                if let name = result.name { return name }
            }
        } else if let name = try await CLGeocoder().reverseGeocodeLocation(location).first?.name {
            return name
        }
        throw RouteError("此处没有可用的地址说明")
    }

    static func plan(_ stops:[Waypoint], preset:TravelPreset) async throws -> [Waypoint] {
        try await TrackEditing.directions(stops:stops) { from,to in
            let request = MKDirections.Request()
            request.source = from.place
            request.destination = to.place
            switch preset {
            case .car: request.transportType = .automobile
            case .bicycle: request.transportType = .cycling
            case .walk,.run: request.transportType = .walking
            }
            let reply = try await MKDirections(request:request).calculate()
            guard let line = reply.routes.first?.polyline else { throw RouteError("当前交通方式没有可用道路") }
            var points = [CLLocationCoordinate2D](repeating:.init(),count:line.pointCount)
            line.getCoordinates(&points,range:NSRange(location:0,length:points.count))
            return try points.map { try Waypoint($0) }
        }
    }
}

/// A single user-initiated measurement, kept separate from the simulated stream and the archive.
@MainActor
final class PositionProbe: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published private(set) var measured: CLLocation?
    @Published private(set) var message: String?
    private var manager: CLLocationManager?
    private var waiting = false

    func request() {
        waiting = true
        if manager == nil {
            manager = CLLocationManager()
            manager?.delegate = self
            manager?.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        }
        guard let manager else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedAlways,.authorizedWhenInUse: waiting = false; manager.requestLocation()
        default: message = "未获得定位权限，仍可继续测试轨迹。"
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor [weak self] in
            guard let self, self.waiting, let manager = self.manager else { return }
            switch manager.authorizationStatus {
            case .authorizedAlways,.authorizedWhenInUse: self.waiting = false; manager.requestLocation()
            case .denied,.restricted: self.waiting = false; self.message = "未获得定位权限，仍可继续测试轨迹。"
            default: break
            }
        }
    }

    nonisolated func locationManager(_ manager:CLLocationManager, didUpdateLocations locations:[CLLocation]) {
        Task { @MainActor [weak self] in
            self?.measured = locations.last
            self?.message = nil
        }
    }

    nonisolated func locationManager(_ manager:CLLocationManager, didFailWithError error:Error) {
        Task { @MainActor [weak self] in self?.message = error.localizedDescription }
    }
}

private final class Pin: MKPointAnnotation {
    let index: Int
    init(_ index:Int, point:Waypoint, title:String) {
        self.index = index
        super.init()
        self.coordinate = point.coordinate
        self.title = title
    }
}

struct WaypointMap: MapHost {
    @ObservedObject var desk: Workspace
    let layer: Int
    let search: SearchDesk

    func makeCoordinator() -> Coordinator { Coordinator(desk:desk,search:search) }

    #if os(macOS)
    func makeNSView(context:Context) -> MKMapView { context.coordinator.make() }
    func updateNSView(_ view:MKMapView,context:Context) { context.coordinator.draw(view,layer:layer) }
    #else
    func makeUIView(context:Context) -> MKMapView { context.coordinator.make() }
    func updateUIView(_ view:MKMapView,context:Context) { context.coordinator.draw(view,layer:layer) }
    #endif

    @MainActor final class Coordinator: NSObject, MKMapViewDelegate {
        private let desk: Workspace, search: SearchDesk
        private var route = [Waypoint](), pinValues = [Waypoint]()
        private var lastZoom = -1, layer = -1
        private var line: MKPolyline?
        private var current: MKPointAnnotation?
        private weak var map: MKMapView?
        private var pen: MapPan?
        private var tap: MapTap?

        init(desk:Workspace,search:SearchDesk) {
            self.desk = desk
            self.search = search
        }

        func make() -> MKMapView {
            let view = MKMapView(frame:.zero)
            view.delegate = self
            view.isRotateEnabled = false
            view.showsCompass = true
            let select = MapTap(target:self,action:#selector(choose(_:)))
            let pen = MapPan(target:self,action:#selector(stroke(_:)))
            #if os(iOS)
            pen.maximumNumberOfTouches = 1
            #endif
            view.addGestureRecognizer(select)
            view.addGestureRecognizer(pen)
            self.pen = pen
            self.tap = select
            self.map = view
            let center = CLLocationCoordinate2D(latitude:31.24,longitude:121.49)
            view.setRegion(MKCoordinateRegion(center:center,latitudinalMeters:1200,longitudinalMeters:1200),animated:false)
            return view
        }

        @objc private func choose(_ gesture:MapTap) {
            guard let map,desk.canEdit else { return }
            let location = gesture.location(in:map)
            #if os(macOS)
            var hit = map.hitTest(location)
            #else
            var hit = map.hitTest(location,with:nil)
            #endif
            while let view=hit {
                if view is MKAnnotationView { return }
                hit = view.superview
            }
            desk.attempt {
                desk.add(try Waypoint(map.convert(location,toCoordinateFrom:map)))
            }
        }

        @objc private func stroke(_ gesture:MapPan) {
            guard let map,desk.drawing else { return }
            let raw = map.convert(gesture.location(in:map),toCoordinateFrom:map)
            desk.attempt { desk.draw(try Waypoint(raw), ended:gesture.state == .ended) }
        }

        func draw(_ view:MKMapView,layer:Int) {
            if layer != self.layer {
                self.layer = layer
                if layer == 1 { view.preferredConfiguration = MKImageryMapConfiguration() }
                else if layer == 2 { view.preferredConfiguration = MKHybridMapConfiguration() }
                else { view.preferredConfiguration = MKStandardMapConfiguration() }
            }
            view.isScrollEnabled = !desk.drawing
            pen?.isEnabled = desk.drawing && desk.canEdit
            tap?.isEnabled = !desk.drawing && desk.canEdit
            let pins = desk.pins
            var display = desk.effective
            if desk.kind == .loop, display.count > 1, display.last != display.first { display.append(display[0]) }
            if route != display {
                route = display
                if let line { view.removeOverlay(line); self.line = nil }
                if route.count > 1 {
                    let coords = route.map(\.coordinate)
                    let overlay = MKPolyline(coordinates:coords,count:coords.count)
                    view.addOverlay(overlay)
                    line = overlay
                }
            }
            if pins != pinValues {
                pinValues = pins
                view.removeAnnotations(view.annotations.compactMap { $0 as? Pin })
                for (index,p) in pins.enumerated() where pins.count <= 30 || index==0 || index==pins.count-1 {
                    let title = pins.count == 1 ? "位置" : index == 0 ? "起点" : index == pins.count-1 ? "终点" : "途经 \(index)"
                    view.addAnnotation(Pin(index,point:p,title:title))
                }
            }
            for pin in view.annotations.compactMap({ $0 as? Pin }) {
                view.view(for:pin)?.isDraggable = desk.canEdit && !desk.drawing
            }
            if lastZoom != desk.zoomRequest {
                lastZoom = desk.zoomRequest
                if let line, line.boundingMapRect.size.width < MKMapRect.world.size.width/2 {
                    let rect = line.boundingMapRect
                    let padding = max(180,max(rect.size.width,rect.size.height)*0.2)
                    view.setVisibleMapRect(rect.insetBy(dx:-padding,dy:-padding),animated:false)
                } else if let start = pins.first {
                    view.setRegion(MKCoordinateRegion(center:start.coordinate,latitudinalMeters:650,longitudinalMeters:650),animated:false)
                }
            }
            if let fix = desk.run?.fix {
                let cursor = current ?? MKPointAnnotation()
                cursor.title = "测试位置"
                cursor.coordinate = Waypoint(fix).coordinate
                if current == nil { view.addAnnotation(cursor); current = cursor }
                if desk.follow { view.setCenter(cursor.coordinate, animated:false) }
            } else if let current {
                view.removeAnnotation(current)
                self.current = nil
            }
        }

        func mapViewDidChangeVisibleRegion(_ mapView:MKMapView) {
            search.completer.region = mapView.region
        }

        func mapView(_ mapView:MKMapView, rendererFor overlay:MKOverlay) -> MKOverlayRenderer {
            guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay:overlay) }
            let renderer = MKPolylineRenderer(polyline:line)
            renderer.strokeColor = .systemTeal
            renderer.lineWidth = 5
            renderer.lineCap = .round
            renderer.lineJoin = .round
            return renderer
        }

        func mapView(_ mapView:MKMapView,viewFor annotation:MKAnnotation) -> MKAnnotationView? {
            let pin = annotation as? Pin
            let marker = MKMarkerAnnotationView(annotation:annotation,reuseIdentifier:nil)
            marker.markerTintColor = pin == nil ? .systemOrange : .systemTeal
            marker.glyphText = pin.map { String($0.index+1) } ?? "◎"
            marker.canShowCallout = true
            marker.isDraggable = pin != nil && desk.canEdit && !desk.drawing
            marker.displayPriority = pin == nil ? .required : .defaultHigh
            return marker
        }

        func mapView(_ mapView:MKMapView,annotationView view:MKAnnotationView,
                     didChange newState: MKAnnotationView.DragState, fromOldState oldState:MKAnnotationView.DragState) {
            guard let pin = view.annotation as? Pin, newState == .ending, desk.pins.indices.contains(pin.index) else { return }
            let height = desk.pins[pin.index].altitude
            desk.attempt { desk.edit(pin.index,point:try Waypoint(pin.coordinate,altitude:height)) }
            view.dragState = .none
        }
    }
}
