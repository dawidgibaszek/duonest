import CoreLocation
import Darwin
import Foundation
import OSLog
import Security
import UIKit

// Both processes read this file before collecting or sending a fix.
struct LocationSharingGrant: Codable, Equatable {
    private static let group = "group.com.belka.duonest"
    static let continuousExpiry: Double = 253402300799000
    let id: String
    let expiresAt: Double
    // Older consent files decode without a Keychain reference.
    let deviceAccount: UUID?

    var expiry: Date { Date(timeIntervalSince1970: expiresAt / 1000) }
    var isActive: Bool { expiresAt.isFinite && expiry > Date() }
    var isCurrent: Bool { isActive && Self.read() == self && device != nil }

    static var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appendingPathComponent("location-sharing-grant.json")
    }

    static func read() -> Self? {
        guard let file, let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }

    func save(device: LocationDevice) throws {
        guard let file = Self.file, let query = keychainQuery else { throw CocoaError(.fileNoSuchFile) }
        var attributes = query
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        attributes[kSecValueData as String] = try JSONEncoder().encode(device)
        let status = SecItemAdd(attributes as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        do {
            try JSONEncoder().encode(self).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            try? removeDevice()
            throw error
        }
    }

    static func remove() throws {
        let grant = read()
        guard let file else { throw CocoaError(.fileNoSuchFile) }
        do {
            try FileManager.default.removeItem(at: file)
        } catch let error as CocoaError {
            if error.code != .fileNoSuchFile {
                try? grant?.removeDevice()
                throw error
            }
        }
        try grant?.removeDevice()
    }

    private var keychainQuery: [String: Any]? {
        guard let deviceAccount else { return nil }
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccessGroup as String: Self.group,
            kSecAttrService as String: "com.belka.duonest.location-device",
            kSecAttrAccount as String: deviceAccount.uuidString
        ]
    }

    var device: LocationDevice? {
        guard var query = keychainQuery else { return nil }
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(LocationDevice.self, from: data)
    }

    func removeDevice() throws {
        guard let query = keychainQuery else { return }
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
    }
}

struct LocationDevice: Codable, Equatable {
    let userId: String
    let secret: String

    var bearer: String? {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!'~*()")
        guard !userId.isEmpty, userId.utf8.count <= 512,
              let encoded = userId.addingPercentEncoding(withAllowedCharacters: allowed),
              LocationPushRequest.isToken(secret) else { return nil }
        return "\(encoded).\(secret)"
    }
}

struct LocationPushRequest {
    let requestId: String
    let expiry: Date

    init?(_ payload: [AnyHashable: Any]) {
        guard payload["action"] as? String == "duo_location_request",
              let requestId = payload["requestId"] as? String, Self.isRequestIdentifier(requestId),
              let expiresAt = (payload["expiresAt"] as? String).flatMap({ Double($0) })
                ?? (payload["expiresAt"] as? NSNumber)?.doubleValue,
              let expiry = Self.futureDate(expiresAt) else { return nil }
        self.requestId = requestId
        self.expiry = expiry
    }

    static func isRequestIdentifier(_ value: String) -> Bool {
        value.utf8.count == 32 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func isToken(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 256 &&
            value.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) ||
                (97...122).contains($0) || $0 == 45 || $0 == 95 }
    }

    static func futureDate(_ milliseconds: Double) -> Date? {
        guard milliseconds.isFinite, milliseconds <= LocationSharingGrant.continuousExpiry else { return nil }
        let date = Date(timeIntervalSince1970: milliseconds / 1000)
        return date > Date() ? date : nil
    }
}

// The server allows retried claims, so hold this across acquisition and upload in both processes.
final class LocationRequestLock {
    private let descriptor: Int32

    init?() {
        guard let file = LocationSharingGrant.file else { return nil }
        let descriptor = open(file.appendingPathExtension("requests.lock").path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        guard descriptor >= 0 else { return nil }
        while flock(descriptor, LOCK_EX | LOCK_NB) != 0 {
            if errno == EINTR { continue }
            close(descriptor)
            return nil
        }
        self.descriptor = descriptor
    }

    deinit { close(descriptor) }
}

enum LocationUpload {
    enum Outcome { case saved, skipped, failed }
    enum Failure: String {
        case permissionDenied = "permission-denied"
        case servicesDisabled = "services-disabled"
        case unavailable
    }

    struct Claim: Decodable {
        let credential: String
        let expiresAt: Double
        let lowPower: Bool?
    }

    static func claim(_ push: LocationPushRequest, grant: LocationSharingGrant,
                      completion: @escaping (Claim?) -> Void) -> URLSessionDataTask? {
        guard grant.isCurrent, push.expiry > Date(),
              let bearer = grant.device?.bearer,
              let request = post("claim", body: ["grantId": grant.id, "requestId": push.requestId],
                                 credential: bearer, timeout: 6) else { return nil }
        return URLSession.shared.dataTask(with: request) { data, response, error in
            let claim: Claim?
            if error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let data,
               let body = try? JSONDecoder().decode(Claim.self, from: data),
               !body.credential.isEmpty, body.credential.utf8.count <= 1600,
               body.credential.utf8.allSatisfy({ (33...126).contains($0) }),
               LocationPushRequest.futureDate(body.expiresAt) != nil {
                claim = body
            } else {
                claim = nil
            }
            DispatchQueue.main.async { completion(claim) }
        }
    }

    // Distinguish a device-wide switch from permission without querying it on the main thread.
    static func checkServices(completion: @escaping (Bool) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let enabled = CLLocationManager.locationServicesEnabled()
            DispatchQueue.main.async { completion(enabled) }
        }
    }

    static func isUsableFix(_ fix: CLLocation, since: Date?) -> Bool {
        CLLocationCoordinate2DIsValid(fix.coordinate) && (0...50_000).contains(fix.horizontalAccuracy) &&
            (-60...30).contains(fix.timestamp.timeIntervalSinceNow) && (since.map { fix.timestamp >= $0 } ?? true)
    }

    static func samplingBudget(until expiry: Date, lowPower: Bool) -> TimeInterval {
        let remaining = max(0, expiry.timeIntervalSinceNow - 5)
        return lowPower ? min(8, remaining) : remaining
    }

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

    @MainActor
    static func request(_ fix: CLLocation, place: CLPlacemark?, credential: String) -> URLRequest? {
        var body: [String: Any] = [
            "latitude": fix.coordinate.latitude,
            "longitude": fix.coordinate.longitude,
            "accuracy": fix.horizontalAccuracy,
            "captured_at": fix.timestamp.timeIntervalSince1970 * 1000,
            "address": ["street": place?.thoroughfare ?? "", "number": place?.subThoroughfare ?? "",
                        "city": place?.locality ?? place?.subAdministrativeArea ?? "", "country": place?.country ?? ""]
        ]
        let device = UIDevice.current
        let wasMonitoring = device.isBatteryMonitoringEnabled
        if !wasMonitoring { device.isBatteryMonitoringEnabled = true }
        let level = device.batteryLevel
        if !wasMonitoring { device.isBatteryMonitoringEnabled = false }
        if (0...1).contains(level) {
            body["battery_percent"] = Int((level * 100).rounded())
        }
        return post("update", body: body, credential: credential)
    }

    static func request(failure: Failure, credential: String) -> URLRequest? {
        post("update", body: ["locationStatus": failure.rawValue], credential: credential)
    }

    private static func post(_ endpoint: String, body: [String: Any], credential: String,
                             timeout: TimeInterval = 10) -> URLRequest? {
        guard let url = URL(string: "https://duonestapp.pl/api/location/\(endpoint)"),
              let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.httpBody = data
        return request
    }
}
