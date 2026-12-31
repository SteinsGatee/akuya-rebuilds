import XCTest

final class RouteCastUITests: XCTestCase {
    @MainActor
    func testBundledWalkAndRecordedPackets() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let sample = app.buttons["route.sample"]
        XCTAssertTrue(sample.waitForExistence(timeout: 30))
        let toggle = app.buttons["route.transport"]
        XCTAssertFalse(toggle.isEnabled)
        sample.tap()
        XCTAssertTrue(toggle.isEnabled)
        if !toggle.isHittable {
            // Drag along the margin. A gesture inside the map would pan the map instead.
            let edge = app.coordinate(withNormalizedOffset: CGVector(dx: 0.025, dy: 0.72))
            edge.press(forDuration: 0.1, thenDragTo: edge.withOffset(CGVector(dx: 0, dy: -220)))
        }
        toggle.tap()
        XCTAssertTrue(toggle.label.contains("暂停"))
        toggle.tap()
        XCTAssertTrue(toggle.label.contains("继续"))
        toggle.tap()
        XCTAssertTrue(toggle.label.contains("暂停"))
        let stop = app.buttons["route.stop"]
        XCTAssertTrue(stop.isEnabled)
        stop.tap()
        XCTAssertFalse(stop.isEnabled)
        app.buttons["route.packets"].tap()
        XCTAssertTrue(app.staticTexts["实测与报文"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["导出实测 GPX"].isEnabled)
        app.swipeUp()
        let sentence = app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "RMC,", "GGA,"))
            .firstMatch
        XCTAssertTrue(sentence.waitForExistence(timeout: 10))
    }
}
