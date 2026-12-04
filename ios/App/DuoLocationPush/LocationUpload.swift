import CoreLocation
import Foundation
import OSLog

enum LocationUpload {
    enum Outcome { case saved, skipped, failed }

    static func logResult(data: Data?, response: URLResponse?, error: Error?, kind: String, logger: Logger) -> Outcome {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 200 && error == nil {
            if let data, let payload = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
               payload["outcome"] as? String == "skipped" {
                logger.info("Location upload skipped (kind \(kind, privacy: .public))")
                return .skipped
            }
            logger.info("Location upload accepted (kind \(kind, privacy: .public))")
            return .saved
        }
        let code = error.map { ($0 as NSError).code } ?? 0
        logger.warning("Location upload failed (kind \(kind, privacy: .public), HTTP \(status, privacy: .public), code \(code, privacy: .public))")
        return .failed
    }

    static func request(_ fix: CLLocation, place: CLPlacemark?, credential: String) -> URLRequest? {
        let body: [String: Any] = [
            "latitude": fix.coordinate.latitude,
            "longitude": fix.coordinate.longitude,
            "accuracy": fix.horizontalAccuracy,
            "captured_at": fix.timestamp.timeIntervalSince1970 * 1000,
            "address": ["street": place?.thoroughfare ?? "", "number": place?.subThoroughfare ?? "",
                        "city": place?.locality ?? place?.subAdministrativeArea ?? "", "country": place?.country ?? ""]
        ]
        guard let url = URL(string: "https://duonestapp.pl/api/location/update"),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.httpBody = data
        return request
    }
}
