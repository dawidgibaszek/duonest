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

struct DuoHistoryTripDetector: Codable {
    private(set) var trip: DuoHistoryTrip?
    private(set) var anchor: DuoHistoryPoint?
    private var candidate: DuoHistoryPoint?
    private var lastMovingAt: Int64?
    private var movingAnchor: DuoHistoryPoint?

    static let maximumGap: Int64 = 15 * 60_000
    mutating func record(_ point: DuoHistoryPoint, speed: Double?) -> DuoHistoryTrip? {
        if let previous = trip?.points.last {
            let elapsed = point.capturedAt - previous.capturedAt
            guard elapsed >= 5_000 else { return nil }
            if elapsed > Self.maximumGap {
                let finished = finish()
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
            if let trip, trip.points.count == 1_200 {
                self.trip = DuoHistoryTrip(points: [point])
                return trip
            }
            return nil
        }

        guard let anchor else {
            self.anchor = point
            return nil
        }
        let elapsed = point.capturedAt - anchor.capturedAt
        guard elapsed >= 5_000 else { return nil }
        if elapsed > Self.maximumGap {
            self.anchor = point
            candidate = nil
            return nil
        }
        guard anchor.distance(to: point) > max(24, anchor.accuracy + point.accuracy) else {
            candidate = nil
            if speed.map({ $0 < 0.6 }) == true, elapsed > 25_000,
               anchor.distance(to: point) < max(8, anchor.accuracy) {
                self.anchor = point
            }
            return nil
        }
        guard let candidate else {
            self.candidate = point
            return nil
        }
        let candidateElapsed = point.capturedAt - candidate.capturedAt
        guard candidateElapsed >= 5_000 else { return nil }
        if candidateElapsed > 90_000 || candidate.distance(to: point) > max(100, 95 * Double(candidateElapsed) / 1000) {
            self.candidate = point
            return nil
        }
        let moved = speed.map { $0 >= 0.9 } ?? false
        guard moved || candidate.distance(to: point) > max(12, candidate.accuracy + point.accuracy) else { return nil }
        trip = DuoHistoryTrip(points: [anchor, candidate, point])
        self.candidate = nil
        movingAnchor = point
        lastMovingAt = point.capturedAt
        return nil
    }

    mutating func recover(at timestamp: Int64) -> DuoHistoryTrip? {
        guard let last = trip?.points.last, timestamp - last.capturedAt > Self.maximumGap else { return nil }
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
