// swift-tools-version: 5.9
import PackageDescription
let package = Package(
    name: "RouteCast",
    platforms: [.macOS(.v13), .iOS(.v16)],
    products: [.library(name: "RouteKit", targets: ["RouteKit"]),
               .executable(name: "routecast", targets: ["routecast"])],
    targets: [
        .target(name: "RouteKit"),
        .executableTarget(name: "routecast", dependencies: ["RouteKit"]),
        .executableTarget(name: "RouteChecks", dependencies: ["RouteKit"], path: "Tests/RouteKitTests")
    ]
)
