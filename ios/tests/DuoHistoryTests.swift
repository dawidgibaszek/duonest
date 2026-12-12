import Foundation
// macOS: swiftc ios/App/App/DuoHistory{Trip,Store}.swift ios/tests/DuoHistoryTests.swift -o /tmp/duo-history-tests
// Linux: use the same command with -D DUO_HISTORY_STORE_TESTS to include filesystem checks.
@main
struct DuoHistoryTests {
    private static let epoch: Int64 = 1_800_000_000_000

    private static func fix(_ seconds: Int64, _ metres: Double, activity: String = "vehicle", accuracy: Double = 5) -> DuoHistoryPoint {
        DuoHistoryPoint(capturedAt: epoch + seconds * 1000, latitude: 0, longitude: metres / 111_195,
                        accuracy: accuracy, activity: activity, confidence: 0.9)
    }

    static func main() throws {
        precondition(DuoHistoryTripDetector.sampleInterval(activity: "vehicle", speed: 20, powerLimited: true) == 25_000)
        precondition(DuoHistoryTripDetector.sampleInterval(activity: "unknown", speed: 20, powerLimited: false) == 5_000)
        precondition(DuoHistoryTripDetector.sampleInterval(activity: "walking", speed: 1, powerLimited: false) == 12_000)
        precondition(DuoHistoryTripDetector.sampleInterval(activity: "stationary", speed: 0, powerLimited: false) == 20_000)
        var probe = DuoHistoryTripDetector()
        precondition(probe.needsForegroundProbe(at: epoch, hasBoundary: true))
        _ = probe.record(fix(0, 0), speed: 0)
        precondition(!probe.needsForegroundProbe(at: epoch + 10_000, hasBoundary: true))
        precondition(probe.needsForegroundProbe(at: epoch + 10_000, hasBoundary: false))
        precondition(probe.needsForegroundProbe(at: epoch + 300_000, hasBoundary: true))
        _ = probe.record(fix(15, 50), speed: 4)
        precondition(probe.needsForegroundProbe(at: epoch + 20_000, hasBoundary: true))

        var idle = DuoHistoryTripDetector()
        for offset in 0..<120 {
            let point = fix(Int64(offset) * 15, offset.isMultiple(of: 2) ? 13 : 0, activity: "stationary", accuracy: 18)
            precondition(idle.record(point, speed: 0) == nil)
        }
        precondition(idle.trip == nil)

        var trip = DuoHistoryTripDetector()
        precondition(trip.record(fix(0, 0), speed: 0) == nil)
        precondition(trip.record(fix(5, 40), speed: 8) == nil)
        precondition(trip.record(fix(4, 30), speed: 8) == nil)
        precondition(trip.record(fix(10, 78), speed: 8) == nil)
        let id = trip.trip?.tripId
        let encoded = try JSONEncoder().encode(trip)
        trip = try JSONDecoder().decode(DuoHistoryTripDetector.self, from: encoded)
        precondition(trip.trip?.tripId == id)
        precondition(trip.record(fix(15, 5_000), speed: nil) == nil)
        precondition(trip.trip?.points.count == 3)
        precondition(trip.record(fix(20, 130), speed: 7) == nil)
        precondition(trip.record(fix(60, 130, activity: "stationary"), speed: 0) == nil)
        precondition(trip.record(fix(125, 130, activity: "stationary"), speed: 0) == nil)
        precondition(trip.trip?.tripId == id)
        precondition(trip.record(fix(130, 170), speed: 7) == nil)
        precondition(trip.record(fix(310, 170, activity: "stationary"), speed: 0) == nil)
        guard let complete = trip.record(fix(551, 170, activity: "stationary"), speed: 0) else {
            fatalError("Expected a complete trip after the terminal dwell")
        }
        precondition(complete.tripId == id && trip.trip == nil)
        precondition(complete.points.last?.capturedAt == epoch + 130_000)
        precondition(complete.points.contains(where: { $0.capturedAt == epoch + 125_000 }))
        let wire = try JSONSerialization.jsonObject(with: JSONEncoder().encode(complete)) as? [String: Any]
        precondition(wire?["version"] as? Int == 1)
        precondition((wire?["points"] as? [[Any]])?.first?.count == 6)

        var recover = DuoHistoryTripDetector()
        _ = recover.record(fix(0, 0), speed: 0)
        _ = recover.record(fix(5, 40), speed: 8)
        _ = recover.record(fix(10, 78), speed: 8)
        precondition(recover.recover(at: epoch + 500_000) == nil)
        precondition(recover.recover(at: epoch + 1_000_000)?.points.count == 3)
        precondition(recover.trip == nil)

        var paused = DuoHistoryTripDetector()
        _ = paused.record(fix(0, 0), speed: 0)
        _ = paused.record(fix(10, 70), speed: 7)
        _ = paused.record(fix(20, 140), speed: 7)
        _ = paused.record(fix(120, 140), speed: 0)
        var timedOut = paused
        let interrupted = paused.record(fix(1_021, 450), speed: nil)
        let timed = timedOut.recover(at: epoch + 1_021_000)
        precondition(interrupted?.points.count == 3 && interrupted?.points.last?.capturedAt == epoch + 20_000)
        precondition(interrupted?.points.map(\.capturedAt) == timed?.points.map(\.capturedAt))
        precondition(paused.anchor?.capturedAt == epoch + 1_021_000)

        var delayed = DuoHistoryTripDetector()
        _ = delayed.record(fix(0, 0), speed: nil)
        _ = delayed.record(fix(10, 50), speed: nil)
        delayed = try JSONDecoder().decode(DuoHistoryTripDetector.self, from: JSONEncoder().encode(delayed))
        precondition(delayed.latestFixAt == epoch + 10_000)
        _ = delayed.record(fix(6, 0), speed: 0)
        _ = delayed.record(fix(20, 100), speed: nil)
        precondition(delayed.trip?.points.count == 3)

        var jump = DuoHistoryTripDetector()
        _ = jump.record(fix(0, 0), speed: 0)
        _ = jump.record(fix(5, 5_000), speed: nil)
        _ = jump.record(fix(10, 5_040), speed: 8)
        precondition(jump.trip == nil && !jump.awaitingMovementConfirmation)
        _ = jump.record(fix(15, 80), speed: 8)
        _ = jump.record(fix(20, 5_050), speed: 8)
        _ = jump.record(fix(25, 160), speed: 8)
        precondition(jump.trip?.points.map(\.capturedAt) == [epoch, epoch + 15_000, epoch + 25_000])

        var longTrip = DuoHistoryTripDetector()
        for seconds in stride(from: 0, through: 4_400, by: 10) {
            precondition(longTrip.record(fix(Int64(seconds), Double(seconds * 20)), speed: 20) == nil)
        }
        let lastMeasurement = epoch + 4_400_000
        let deadline = lastMeasurement + DuoHistoryTripDetector.maximumGap
        precondition(longTrip.interruptionDeadline == deadline + 1)
        precondition(longTrip.recover(at: deadline) == nil)
        let recovered = longTrip.recover(at: deadline + 1)
        precondition(recovered?.points.count == 441 && recovered?.points.last?.capturedAt == lastMeasurement)
        precondition(longTrip.recover(at: deadline + 2) == nil)

        // Significant-change fixes can arrive many minutes apart when the sampler first wakes.
        var sparse = DuoHistoryTripDetector()
        _ = sparse.record(fix(0, 0), speed: nil)
        _ = sparse.record(fix(600, 4_000), speed: nil)
        precondition(sparse.awaitingMovementConfirmation)
        sparse = try JSONDecoder().decode(DuoHistoryTripDetector.self, from: JSONEncoder().encode(sparse))
        _ = sparse.record(fix(1_200, 8_000), speed: nil)
        precondition(sparse.trip?.points.count == 3)
        precondition(sparse.recover(at: epoch + 2_101_000)?.points.count == 3)

        var stoppedCandidate = DuoHistoryTripDetector()
        _ = stoppedCandidate.record(fix(0, 0), speed: nil)
        _ = stoppedCandidate.record(fix(200, 500), speed: nil)
        _ = stoppedCandidate.record(fix(400, 502), speed: nil)
        precondition(stoppedCandidate.trip == nil)
        _ = stoppedCandidate.record(fix(410, 550), speed: 5)
        _ = stoppedCandidate.record(fix(420, 600), speed: 5)
        precondition(stoppedCandidate.trip?.points.first?.capturedAt == epoch + 400_000)

        var acrossPackets = DuoHistoryTripDetector()
        var firstPacket: DuoHistoryTrip?
        for sample in 0...1_200 {
            if let packet = acrossPackets.record(fix(Int64(sample * 5), Double(sample * 40)), speed: 8) {
                precondition(firstPacket == nil)
                firstPacket = packet
            }
        }
        let tail = acrossPackets.recover(at: epoch + 7_000_000)
        precondition(firstPacket?.points.count == 1_199 && tail?.points.count == 3)
        precondition(firstPacket?.points.last?.capturedAt == tail?.points.first?.capturedAt)
        precondition(tail?.points.last?.capturedAt == epoch + 6_000_000)

        try checkUpload(complete)
        checkAcknowledgment()
        #if canImport(Security) || DUO_HISTORY_STORE_TESTS
        try checkGrant()
        try checkPublishedCheckpoint()
        #endif
    }

    private static func checkAcknowledgment() {
        func result(_ code: Int, _ body: String, payloadBytes: Int64 = 20_000) -> DuoHistoryUploadResult {
            DuoHistoryUploadResult(status: code, data: Data(body.utf8), payloadBytes: payloadBytes)
        }
        precondition(result(200, #"{"accepted":true}"#) == .accepted)
        precondition(result(200, #"{"accepted":1}"#) == .retry)
        precondition(result(200, "<html>") == .retry)
        precondition(result(204, "") == .retry)
        precondition(result(404, "") == .retry)
        precondition(result(403, "") == .retry)
        precondition(result(413, "") == .retry)
        precondition(result(413, "", payloadBytes: 400_000) == .invalidTrip)
        precondition(result(400, #"{"error":"location_history_request_invalid"}"#) == .invalidTrip)
        precondition(result(401, #"{"error":"location_history_session_invalid"}"#) == .invalidSession)
        precondition(result(403, #"{"error":"location_history_unavailable"}"#) == .invalidSession)
        precondition(result(503, #"{"accepted":true}"#) == .retry)
    }

    private static func checkUpload(_ trip: DuoHistoryTrip) throws {
        let data = try JSONEncoder().encode(DuoHistoryUploadBody(payload: trip))
        let body = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        precondition(Set(body.keys) == ["version", "tripId", "payload"])
        precondition(body["version"] as? Int == 3 && body["tripId"] as? String == trip.tripId)
        let payload = body["payload"] as! [String: Any]
        precondition(Set(payload.keys) == ["version", "tripId", "points"])
        precondition(payload["version"] as? Int == 1 && payload["tripId"] as? String == trip.tripId)
        let points = payload["points"] as! [[Any]]
        precondition(points.count == trip.points.count && points.first?.count == 6)
    }

    #if canImport(Security) || DUO_HISTORY_STORE_TESTS
    private static func checkPublishedCheckpoint() throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: directory) }
        var detector = DuoHistoryTripDetector()
        _ = detector.record(fix(0, 0), speed: nil)
        _ = detector.record(fix(10, 50), speed: nil)
        _ = detector.record(fix(20, 100), speed: nil)
        guard let trip = detector.trip else { fatalError("Expected an active trip") }
        try JSONEncoder().encode(detector).write(to: directory.appendingPathComponent("active.json"))
        let packet = directory.appendingPathComponent("trip-v3-\(trip.tripId).json")
        try JSONEncoder().encode(DuoHistoryUploadBody(payload: trip)).write(to: packet)
        let restored = try DuoHistoryStore.loadDetector(in: directory)
        precondition(restored.trip == nil && files.fileExists(atPath: packet.path))
        try files.removeItem(at: packet)
        let afterUpload = try DuoHistoryStore.loadDetector(in: directory)
        precondition(afterUpload.trip == nil)
    }

    private static func checkGrant() throws {
        let grant = DuoHistoryGrant(uid: "alice", token: String(repeating: "a", count: 43),
                                    endpoint: "https://duonestapp.pl/api/location/history/upload",
                                    expiresAt: Date(timeIntervalSinceNow: 60).timeIntervalSince1970 * 1000)!
        let data = try JSONEncoder().encode(grant)
        let fields = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        precondition(Set(fields.keys) == ["id", "uid", "token", "endpoint", "expiresAt", "beganAt"])
        let restored = try JSONDecoder().decode(DuoHistoryGrant.self, from: data)
        precondition(restored == grant)
        var legacy = fields
        legacy["profile"] = "balanced"
        let legacyData = try JSONSerialization.data(withJSONObject: legacy)
        let upgraded = try JSONDecoder().decode(DuoHistoryGrant.self, from: legacyData)
        precondition(upgraded == grant)
        let id = UUID().uuidString.lowercased()
        for (name, expected) in [("trip-v3-\(id).json", Optional(id)), ("trip-v3-invalid.json", nil),
                                 ("trip-v3-\(id).tmp", nil), ("active.json", nil)] {
            precondition(DuoHistoryStore.queuedTripId(URL(fileURLWithPath: name)) == expected)
        }
    }
    #endif
}
