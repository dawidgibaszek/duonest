import CryptoKit
import Foundation
import Security

struct DuoLocationSharingScope {
    let uid: String
    let pid: String
    let senderUid: String
    let recipientUid: String

    init?(uid: String, pid: String, senderUid: String, recipientUid: String) {
        guard Self.validIdentifier(uid), Self.validIdentifier(pid), Self.validIdentifier(senderUid),
              Self.validIdentifier(recipientUid), senderUid != recipientUid,
              uid == senderUid || uid == recipientUid else { return nil }
        self.uid = uid
        self.pid = pid
        self.senderUid = senderUid
        self.recipientUid = recipientUid
    }

    var isSender: Bool { uid == senderUid }
    var isRecipient: Bool { uid == recipientUid }

    static func validIdentifier(_ value: String) -> Bool {
        let bytes = value.utf8
        return (1...128).contains(bytes.count) && value != "." && value != ".." && bytes.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 46 || $0 == 95
        }
    }

    func context(kind: DuoLocationSharingKind, id: String, keyId: String) -> Data? {
        guard UUID(uuidString: id)?.uuidString.lowercased() == id,
              Self.validKeyId(keyId) else { return nil }
        return Data("duonest.location.share.v1|\(pid)|\(senderUid)|\(recipientUid)|\(kind.rawValue)|\(id)|\(keyId)".utf8)
    }

    static func validKeyId(_ keyId: String) -> Bool {
        keyId.utf8.count == 22 && Data(base64Url: keyId)?.count == 16
    }
}

enum DuoLocationSharingKind: String {
    case fix, trip, recovery
}

enum DuoLocationSharingCrypto {
    private static let historyAliasService = "com.belka.duonest.location-share.active-history"
    private static let historyAliasLock = NSLock()

    static func createKey(scope: DuoLocationSharingScope) throws -> (keyId: String, transferCode: String) {
        guard scope.isSender else { throw CocoaError(.coderInvalidValue) }
        let bytes = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        let keyId = identifier(bytes)
        try store(bytes, scope: scope, keyId: keyId)
        return (keyId, bytes.base64Url)
    }

    static func importKey(scope: DuoLocationSharingScope, keyId: String, transferCode: String) throws {
        guard scope.isRecipient, transferCode.utf8.count == 43,
              let bytes = Data(base64Url: transferCode), bytes.count == 32, identifier(bytes) == keyId else {
            throw CocoaError(.coderInvalidValue)
        }
        try store(bytes, scope: scope, keyId: keyId)
    }

    static func seal(scope: DuoLocationSharingScope, kind: DuoLocationSharingKind, id: String,
                     keyId: String, payload: String) throws -> DuoLocationCiphertext {
        guard scope.isSender, let aad = scope.context(kind: kind, id: id, keyId: keyId),
              payload.utf8.count <= 120 * 1024 - 16 else { throw CocoaError(.coderInvalidValue) }
        let bytes = try load(scope: scope, keyId: keyId)
        return try DuoLocationCiphertext.seal(Data(payload.utf8), key: SymmetricKey(data: bytes), keyId: keyId, aad: aad)
    }

    static func open(scope: DuoLocationSharingScope, kind: DuoLocationSharingKind, id: String,
                     envelope: DuoLocationCiphertext) throws -> String {
        guard scope.isRecipient, let aad = scope.context(kind: kind, id: id, keyId: envelope.keyId) else {
            throw CocoaError(.coderInvalidValue)
        }
        let bytes = try load(scope: scope, keyId: envelope.keyId)
        return try envelope.open(key: SymmetricKey(data: bytes), aad: aad)
    }

    static func removeKeys(uid: String, pid: String) throws {
        guard DuoLocationSharingScope.validIdentifier(uid), DuoLocationSharingScope.validIdentifier(pid) else {
            throw CocoaError(.coderInvalidValue)
        }
        try historyAliasLock.withLock {
            var historyAliases = aliasServiceQuery()
            historyAliases[kSecAttrGeneric as String] = pairTag(uid: uid, pid: pid)
            try removeKeys(manual: partition(uid: uid, pid: pid), aliases: historyAliases)
        }
    }

    static func removeKey(scope: DuoLocationSharingScope, keyId: String) throws {
        guard DuoLocationSharingScope.validKeyId(keyId) else { throw CocoaError(.coderInvalidValue) }
        try historyAliasLock.withLock {
            var historyAliases = aliasServiceQuery()
            historyAliases[kSecAttrGeneric as String] = pairTag(uid: scope.uid, pid: scope.pid)
            historyAliases[kSecAttrLabel as String] = directionTag(scope: scope, keyId: keyId)
            try removeKeys(manual: query(scope, keyId: keyId), aliases: historyAliases)
        }
    }

    static func prepareHistoryKey(scope: DuoLocationSharingScope, keyId: String, lease: UUID) throws {
        guard scope.isSender, DuoLocationSharingScope.validKeyId(keyId) else { throw CocoaError(.coderInvalidValue) }
        try historyAliasLock.withLock {
            let bytes = try load(scope: scope, keyId: keyId)
            var attributes = aliasQuery(scope: scope, keyId: keyId, lease: lease)
            attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            attributes[kSecValueData as String] = bytes
            let result = SecItemAdd(attributes as CFDictionary, nil)
            guard result == errSecSuccess else { throw keychainError(result) }
        }
    }

    static func removeHistoryKeys() throws {
        try historyAliasLock.withLock {
            let result = SecItemDelete(aliasServiceQuery() as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw keychainError(result) }
        }
    }

    static func sealHistoryTrip(_ payload: Data, tripId: String, scope: DuoLocationSharingScope,
                                keyId: String, lease: UUID) throws -> DuoLocationCiphertext {
        guard scope.isSender, let aad = scope.context(kind: .trip, id: tripId, keyId: keyId) else {
            throw CocoaError(.coderInvalidValue)
        }
        let bytes = try readKey(aliasQuery(scope: scope, keyId: keyId, lease: lease), keyId: keyId)
        return try DuoLocationCiphertext.seal(payload, key: SymmetricKey(data: bytes), keyId: keyId, aad: aad)
    }

    static func identifier(_ bytes: Data) -> String {
        Data(SHA256.hash(data: bytes).prefix(16)).base64Url
    }

    private static func partition(uid: String, pid: String) -> [String: Any] {
        let partition = pairTag(uid: uid, pid: pid).base64Url
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: "com.belka.duonest.location-share.\(partition)",
                kSecAttrSynchronizable as String: false]
    }

    private static func pairTag(uid: String, pid: String) -> Data {
        Data(SHA256.hash(data: Data("\(uid)|\(pid)".utf8)))
    }

    private static func aliasServiceQuery() -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: historyAliasService,
         kSecAttrSynchronizable as String: false]
    }

    private static func aliasQuery(scope: DuoLocationSharingScope, keyId: String, lease: UUID) -> [String: Any] {
        var attributes = aliasServiceQuery()
        attributes[kSecAttrAccount as String] = lease.uuidString
        attributes[kSecAttrGeneric as String] = pairTag(uid: scope.uid, pid: scope.pid)
        attributes[kSecAttrLabel as String] = directionTag(scope: scope, keyId: keyId)
        return attributes
    }

    private static func query(_ scope: DuoLocationSharingScope, keyId: String) -> [String: Any] {
        var attributes = partition(uid: scope.uid, pid: scope.pid)
        attributes[kSecAttrAccount as String] = directionTag(scope: scope, keyId: keyId)
        return attributes
    }

    private static func directionTag(scope: DuoLocationSharingScope, keyId: String) -> String {
        Data(SHA256.hash(data: Data("\(scope.senderUid)|\(scope.recipientUid)|\(keyId)".utf8))).base64Url
    }

    private static func removeKeys(manual: [String: Any], aliases: [String: Any]) throws {
        let historyStatus = SecItemDelete(aliases as CFDictionary)
        let manualStatus = SecItemDelete(manual as CFDictionary)
        for status in [historyStatus, manualStatus] where status != errSecSuccess && status != errSecItemNotFound {
            throw keychainError(status)
        }
    }

    private static func load(scope: DuoLocationSharingScope, keyId: String) throws -> Data {
        try readKey(query(scope, keyId: keyId), keyId: keyId)
    }

    private static func readKey(_ query: [String: Any], keyId: String) throws -> Data {
        var attributes = query
        attributes[kSecReturnData as String] = true
        var item: CFTypeRef?
        let result = SecItemCopyMatching(attributes as CFDictionary, &item)
        guard result == errSecSuccess else { throw keychainError(result) }
        guard let bytes = item as? Data, bytes.count == 32, identifier(bytes) == keyId else {
            throw CocoaError(.coderInvalidValue)
        }
        return bytes
    }

    private static func store(_ bytes: Data, scope: DuoLocationSharingScope, keyId: String) throws {
        var attributes = query(scope, keyId: keyId)
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        attributes[kSecValueData as String] = bytes
        let result = SecItemAdd(attributes as CFDictionary, nil)
        if result == errSecDuplicateItem, try load(scope: scope, keyId: keyId) == bytes { return }
        guard result == errSecSuccess else { throw keychainError(result) }
    }

    private static func keychainError(_ result: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(result))
    }
}
