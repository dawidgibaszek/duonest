import Foundation

struct DuoHistoryPoint: Codable {
    let capturedAt: Int64
    let latitude: Double
    let longitude: Double
    let accuracy: Double
    let activity: String
    let confidence: Double

    init(capturedAt: Int64, latitude: Double, longitude: Double, accuracy: Double, activity: String, confidence: Double) {
        self.capturedAt = capturedAt
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.activity = activity
        self.confidence = confidence
    }

    init(from decoder: Decoder) throws {
        var values = try decoder.unkeyedContainer()
        capturedAt = try values.decode(Int64.self)
        latitude = try values.decode(Double.self)
        longitude = try values.decode(Double.self)
        accuracy = try values.decode(Double.self)
        activity = try values.decode(String.self)
        confidence = try values.decode(Double.self)
    }

    func encode(to encoder: Encoder) throws {
        var values = encoder.unkeyedContainer()
        try values.encode(capturedAt)
        try values.encode(latitude)
        try values.encode(longitude)
        try values.encode(accuracy)
        try values.encode(activity)
        try values.encode(confidence)
    }

    func distance(to other: Self) -> Double {
        let radians = Double.pi / 180
        let latitudeChange = (other.latitude - latitude) * radians / 2
        let longitudeChange = (other.longitude - longitude) * radians / 2
        let haversine = pow(sin(latitudeChange), 2)
            + cos(latitude * radians) * cos(other.latitude * radians) * pow(sin(longitudeChange), 2)
        return 12_742_000 * asin(sqrt(min(1, max(0, haversine))))
    }
}

struct DuoHistoryTrip: Codable {
    let version = 1
    let tripId: String
    var points: [DuoHistoryPoint]

    private enum CodingKeys: String, CodingKey { case version, tripId, points }

    init(points: [DuoHistoryPoint]) {
        tripId = UUID().uuidString.lowercased()
        self.points = points
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        guard try values.decode(Int.self, forKey: .version) == version else {
            throw DecodingError.dataCorruptedError(forKey: .version, in: values, debugDescription: "Unsupported schema")
        }
        tripId = try values.decode(String.self, forKey: .tripId)
        points = try values.decode([DuoHistoryPoint].self, forKey: .points)
    }
}

struct DuoHistoryUploadBody: Encodable {
    let version = 3
    let tripId: String
    let payload: DuoHistoryTrip

    init(payload: DuoHistoryTrip) {
        tripId = payload.tripId
        self.payload = payload
    }
}

enum DuoHistoryUploadResult {
    case accepted, invalidTrip, invalidSession, retry

    static let responseLimit = 4096

    init(status: Int, data: Data, payloadBytes: Int64) {
        struct Reply: Decodable {
            let accepted: Bool?
            let error: String?
        }
        let reply = data.count <= Self.responseLimit ? try? JSONDecoder().decode(Reply.self, from: data) : nil
        switch status {
        case 200..<300 where reply?.accepted == true: self = .accepted
        case 400 where reply?.error == "location_history_request_invalid": self = .invalidTrip
        case 413 where payloadBytes > 384 * 1024: self = .invalidTrip
        case 401 where reply?.error == "location_history_session_invalid": self = .invalidSession
        case 403 where reply?.error == "location_history_unavailable": self = .invalidSession
        default: self = .retry
        }
    }
}

struct DuoHistoryTripDetector: Codable {
    private(set) var trip: DuoHistoryTrip?
    private(set) var anchor: DuoHistoryPoint?
    private var candidate: DuoHistoryPoint?
    private var lastMovingAt: Int64?
    private var movingAnchor: DuoHistoryPoint?

    static let maximumGap: Int64 = 15 * 60_000
    var awaitingMovementConfirmation: Bool { candidate != nil }
    var latestFixAt: Int64? {
        trip?.points.last?.capturedAt ?? candidate?.capturedAt ?? anchor?.capturedAt
    }
    var interruptionDeadline: Int64? {
        trip?.points.last.map { $0.capturedAt + Self.maximumGap + 1 }
    }

    // Region exits, visits, motion and significant changes always bypass this foreground-only check.
    func needsForegroundProbe(at timestamp: Int64, hasBoundary: Bool) -> Bool {
        guard hasBoundary, trip == nil, candidate == nil, let anchor else { return true }
        return timestamp - anchor.capturedAt >= 5 * 60_000
    }

    static func sampleInterval(activity: String, speed: Double?, powerLimited: Bool) -> Int64 {
        if powerLimited { return 25_000 }
        switch activity {
        case "vehicle": return 5_000
        case "cycling", "running": return 8_000
        case "walking": return 12_000
        case "stationary": return 20_000
        default:
            // Motion access is optional. Keep the route detailed when speed alone confirms travel.
            if let speed, speed >= 10 { return 5_000 }
            if let speed, speed >= 3 { return 8_000 }
            return 15_000
        }
    }

    mutating func record(_ point: DuoHistoryPoint, speed: Double?) -> DuoHistoryTrip? {
        if let latestFixAt, point.capturedAt - latestFixAt < 5_000 { return nil }
        if let previous = trip?.points.last {
            let elapsed = point.capturedAt - previous.capturedAt
            if elapsed > Self.maximumGap {
                let finished = finish(endingAt: lastMovingAt)
                anchor = point
                return finished
            }
            guard previous.distance(to: point) <= max(100, 95 * Double(elapsed) / 1000) else { return nil }
            trip?.points.append(point)
            let moved = speed.map { $0 >= 1.2 } ?? false
            if moved || movingAnchor.map({ $0.distance(to: point) > max(18, $0.accuracy + point.accuracy) }) == true {
                lastMovingAt = point.capturedAt
                movingAnchor = point
            }
            if let lastMovingAt, point.capturedAt - lastMovingAt >= stopDuration {
                let finished = finish(endingAt: lastMovingAt)
                anchor = point
                return finished
            }
            // A completed packet is bounded by the current upload schema.
            if let trip, trip.points.count > 1_200 {
                var packet = trip
                packet.points.removeLast(2)
                // Share the boundary and keep three fixes in a publishable continuation.
                self.trip = DuoHistoryTrip(points: Array(trip.points.suffix(3)))
                return packet
            }
            return nil
        }

        guard let anchor else {
            self.anchor = point
            return nil
        }
        let elapsed = point.capturedAt - anchor.capturedAt
        if point.capturedAt - (candidate?.capturedAt ?? anchor.capturedAt) > Self.maximumGap {
            self.anchor = point
            candidate = nil
            return nil
        }
        let distanceFromAnchor = anchor.distance(to: point)
        guard distanceFromAnchor > max(24, anchor.accuracy + point.accuracy) else {
            candidate = nil
            if speed.map({ $0 < 0.6 }) == true, elapsed > 25_000,
               distanceFromAnchor < max(8, anchor.accuracy) {
                self.anchor = point
            }
            return nil
        }
        guard let candidate else {
            guard distanceFromAnchor <= max(100, 95 * Double(elapsed) / 1000) else { return nil }
            self.candidate = point
            return nil
        }
        let candidateElapsed = point.capturedAt - candidate.capturedAt
        let displacement = candidate.distance(to: point)
        guard displacement <= max(100, 95 * Double(candidateElapsed) / 1000) else { return nil }
        // Widely spaced background fixes need measurable displacement to confirm continued movement.
        if candidateElapsed > 90_000 && displacement <= max(24, candidate.accuracy + point.accuracy) {
            self.anchor = point
            self.candidate = nil
            return nil
        }
        let moved = speed.map { $0 >= 0.9 } ?? false
        guard moved || displacement > max(12, candidate.accuracy + point.accuracy) else { return nil }
        trip = DuoHistoryTrip(points: [anchor, candidate, point])
        self.candidate = nil
        movingAnchor = point
        lastMovingAt = point.capturedAt
        return nil
    }

    mutating func recover(at timestamp: Int64) -> DuoHistoryTrip? {
        guard let deadline = interruptionDeadline, timestamp >= deadline else { return nil }
        return finish(endingAt: lastMovingAt)
    }

    private var stopDuration: Int64 {
        movingAnchor?.activity == "vehicle" ? 7 * 60_000 : 4 * 60_000
    }

    mutating func finishAfterObservedStop(at timestamp: Int64) -> DuoHistoryTrip? {
        guard let lastMovingAt, timestamp - lastMovingAt >= stopDuration else { return nil }
        return finish(endingAt: lastMovingAt)
    }

    mutating func finish(endingAt timestamp: Int64? = nil) -> DuoHistoryTrip? {
        var result = trip
        if let timestamp {
            result?.points.removeAll { $0.capturedAt > timestamp }
        }
        self = Self()
        guard let result, result.points.count >= 3 else { return nil }
        return result
    }
}
