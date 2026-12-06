import Foundation
// macOS: swiftc ios/App/App/DuoHistory{Trip,Store}.swift ios/tests/DuoHistoryTests.swift -o /tmp/duo-history-tests
@main
struct DuoHistoryTests {
    private static let epoch: Int64 = 1_800_000_000_000

    private static func fix(_ seconds: Int64, _ metres: Double, activity: String = "vehicle", accuracy: Double = 5) -> DuoHistoryPoint {
        DuoHistoryPoint(capturedAt: epoch + seconds * 1000, latitude: 0, longitude: metres / 111_195,
                        accuracy: accuracy, activity: activity, confidence: 0.9)
    }

    static func main() throws {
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

        try checkUpload(complete)
        #if canImport(Security)
        try checkGrant()
        #endif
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

    #if canImport(Security)
    private static func checkGrant() throws {
        let grant = DuoHistoryGrant(uid: "alice", token: String(repeating: "a", count: 43),
                                    endpoint: "https://duonestapp.pl/api/location/history/upload",
                                    expiresAt: Date(timeIntervalSinceNow: 60).timeIntervalSince1970 * 1000,
                                    profile: "balanced")!
        let data = try JSONEncoder().encode(grant)
        let fields = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        precondition(Set(fields.keys) == ["id", "uid", "token", "endpoint", "expiresAt", "profile", "beganAt"])
        let restored = try JSONDecoder().decode(DuoHistoryGrant.self, from: data)
        precondition(restored == grant)
    }
    #endif
}
