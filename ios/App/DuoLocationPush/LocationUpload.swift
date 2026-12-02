import CoreLocation
import Foundation

enum LocationUpload {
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
