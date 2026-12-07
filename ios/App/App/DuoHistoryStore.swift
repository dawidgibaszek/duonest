import Foundation
#if canImport(Security)
import Security
#endif

struct DuoHistoryGrant: Codable, Equatable {
    let id: UUID
    let uid: String
    let token: String
    let endpoint: URL
    let expiresAt: Double
    let profile: String
    let beganAt: Int64

    var isValid: Bool { expiresAt > Date().timeIntervalSince1970 * 1000 }

    init?(uid: String, token: String, endpoint: String, expiresAt: Double, profile: String) {
        let currentTime = Date().timeIntervalSince1970 * 1000
        guard Self.validUid(uid),
              token.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil,
              expiresAt.isFinite, expiresAt > currentTime, expiresAt < currentTime + 8 * 86_400_000,
              ["economy", "balanced", "precise"].contains(profile),
              let components = URLComponents(string: endpoint),
              components.path == "/api/location/history/upload",
              components.user == nil, components.password == nil, components.query == nil, components.fragment == nil,
              Self.allowed(components), let url = components.url else { return nil }
        id = UUID()
        self.uid = uid
        self.token = token
        self.endpoint = url
        self.expiresAt = expiresAt
        self.profile = profile
        beganAt = Int64(currentTime)
    }

    static func validUid(_ uid: String) -> Bool {
        !uid.isEmpty && uid.utf8.count <= 128 &&
            uid.range(of: "^[A-Za-z0-9._-]+$", options: .regularExpression) != nil
    }

    private static func allowed(_ components: URLComponents) -> Bool {
        if components.scheme == "https", components.host == "duonestapp.pl", components.port == nil { return true }
        #if DEBUG
        return components.scheme == "http" && ["localhost", "127.0.0.1"].contains(components.host ?? "")
        #else
        return false
        #endif
    }
}

struct DuoHistoryRetry: Codable {
    let tripId: String
    let attempts: Int
    let nextAt: Date
}

enum DuoHistoryStore {
    #if canImport(Security)
    private static let keychain: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.belka.duonest.location-history-v3",
        kSecAttrAccount as String: "active"
    ]
    #endif
    private static let fileManager = FileManager.default
    private static let encoder = JSONEncoder()
    private static let decoder = JSONDecoder()
    private static let maxPendingTrips = 64
    private static let tripFilePrefix = "trip-v3-"
    private static let tripFileExtension = "json"

    private static func root() throws -> URL {
        try fileManager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("DuoLocationHistoryV3", isDirectory: true)
    }

    private static func folder(_ grant: DuoHistoryGrant) throws -> URL {
        try root().appendingPathComponent(grant.id.uuidString, isDirectory: true)
    }

    #if canImport(Security)
    static func restore() throws -> DuoHistoryGrant? {
        var query = keychain
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        guard let data = result as? Data else { return nil }
        let grant = try decoder.decode(DuoHistoryGrant.self, from: data)
        do {
            let directory = try folder(grant).resourceValues(forKeys: [.isDirectoryKey])
            guard directory.isDirectory == true else { throw CocoaError(.fileReadNoSuchFile) }
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            // A Keychain record can outlive an app installation, but consent cannot.
            try remove()
            return nil
        }
        return grant
    }

    static func save(_ grant: DuoHistoryGrant) throws {
        var root = try root()
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        let folder = try folder(grant)
        try fileManager.createDirectory(at: folder, withIntermediateDirectories: false)
        var attributes = keychain
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        attributes[kSecValueData as String] = try encoder.encode(grant)
        let status = SecItemAdd(attributes as CFDictionary, nil)
        guard status == errSecSuccess else {
            try? fileManager.removeItem(at: folder)
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
    }

    static func remove() throws {
        let status = SecItemDelete(keychain as CFDictionary)
        let root = try root()
        if fileManager.fileExists(atPath: root.path) { try fileManager.removeItem(at: root) }
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
    }

    #endif

    static func loadDetector(_ grant: DuoHistoryGrant) throws -> DuoHistoryTripDetector {
        try loadDetector(in: folder(grant))
    }

    static func loadDetector(in directory: URL) throws -> DuoHistoryTripDetector {
        let active = directory.appendingPathComponent("active.json")
        do {
            let detector = try decoder.decode(DuoHistoryTripDetector.self, from: Data(contentsOf: active))
            if let id = detector.trip?.tripId, fileManager.fileExists(atPath: tripFile(id, directory: directory).path) {
                // A crash between publishing the packet and replacing its checkpoint left both files.
                try fileManager.removeItem(at: active)
                return DuoHistoryTripDetector()
            }
            return detector
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return DuoHistoryTripDetector()
        }
    }

    static func saveDetector(_ detector: DuoHistoryTripDetector, completed: DuoHistoryTrip?, grant: DuoHistoryGrant) throws {
        let directory = try folder(grant)
        if let completed {
            let file = tripFile(completed.tripId, directory: directory)
            if !fileManager.fileExists(atPath: file.path) {
                guard try queued(grant).count < maxPendingTrips else { throw CocoaError(.fileWriteOutOfSpace) }
                try write(DuoHistoryUploadBody(payload: completed), to: file)
            }
        }
        try write(detector, to: directory.appendingPathComponent("active.json"))
    }

    static func queued(_ grant: DuoHistoryGrant) throws -> [URL] {
        let files = try fileManager.contentsOfDirectory(at: folder(grant),
                                                       includingPropertiesForKeys: [.creationDateKey],
                                                       options: [.skipsHiddenFiles])
        let tripFiles = files.filter { queuedTripId($0) != nil }
        let datedFiles: [(url: URL, createdAt: Date)] = tripFiles.map { file in
            let values = try? file.resourceValues(forKeys: [.creationDateKey])
            return (file, values?.creationDate ?? Date.distantPast)
        }
        let sortedFiles = datedFiles.sorted { left, right in
            if left.createdAt == right.createdAt {
                return left.url.lastPathComponent < right.url.lastPathComponent
            }
            return left.createdAt < right.createdAt
        }
        return sortedFiles.map { $0.url }
    }

    static func queuedTripId(_ file: URL) -> String? {
        let name = file.deletingPathExtension().lastPathComponent
        guard file.pathExtension == tripFileExtension, name.hasPrefix(tripFilePrefix) else { return nil }
        let id = String(name.dropFirst(tripFilePrefix.count))
        return UUID(uuidString: id) == nil ? nil : id
    }

    static func removeTrip(_ tripId: String, grant: DuoHistoryGrant) throws {
        let file = tripFile(tripId, directory: try folder(grant))
        if fileManager.fileExists(atPath: file.path) { try fileManager.removeItem(at: file) }
    }

    private static func tripFile(_ tripId: String, directory: URL) -> URL {
        directory.appendingPathComponent(tripFilePrefix + tripId).appendingPathExtension(tripFileExtension)
    }

    static func retry(_ grant: DuoHistoryGrant) -> DuoHistoryRetry? {
        guard let file = try? folder(grant).appendingPathComponent("retry.json"),
              let data = try? Data(contentsOf: file) else { return nil }
        return try? decoder.decode(DuoHistoryRetry.self, from: data)
    }

    static func saveRetry(_ retry: DuoHistoryRetry, grant: DuoHistoryGrant) throws {
        try write(retry, to: folder(grant).appendingPathComponent("retry.json"))
    }

    private static func write<T: Encodable>(_ value: T, to file: URL) throws {
        try encoder.encode(value).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
