import CryptoKit
import Foundation
import Security

struct DuoHistoryEnvelope: Encodable {
    let version = 2
    let tripId: String
    let owner: DuoLocationCiphertext
    let partner: DuoLocationCiphertext?
    typealias Owner = DuoLocationCiphertext

    init(tripId: String, owner: DuoLocationCiphertext, partner: DuoLocationCiphertext? = nil) {
        self.tripId = tripId
        self.owner = owner
        self.partner = partner
    }
}

struct DuoLocationCiphertext: Codable {
    let keyId: String
    let nonce: String
    let ciphertext: String

    static func seal(_ bytes: Data, key: SymmetricKey, keyId: String, aad: Data) throws -> Self {
        guard bytes.count >= 16, bytes.count <= 120 * 1024 - 16 else { throw CocoaError(.coderInvalidValue) }
        let sealed = try AES.GCM.seal(bytes, using: key, authenticating: aad)
        let nonce = sealed.nonce.withUnsafeBytes { Data($0).base64Url }
        return Self(keyId: keyId, nonce: nonce, ciphertext: (sealed.ciphertext + sealed.tag).base64Url)
    }

    func open(key: SymmetricKey, aad: Data) throws -> String {
        guard nonce.utf8.count == 16, ciphertext.utf8.count <= 160 * 1024,
              let nonceBytes = Data(base64Url: nonce), nonceBytes.count == 12,
              let bytes = Data(base64Url: ciphertext), bytes.count >= 32, bytes.count <= 120 * 1024 else {
            throw CocoaError(.coderInvalidValue)
        }
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonceBytes), ciphertext: bytes.dropLast(16), tag: bytes.suffix(16))
        let opened = try AES.GCM.open(box, using: key, authenticating: aad)
        guard let payload = String(data: opened, encoding: .utf8) else { throw CocoaError(.coderInvalidValue) }
        return payload
    }
}

struct DuoHistoryKey: Codable, Equatable {
    let ownerKey: String
    let ownerKeyId: String

    static func forAccount(_ uid: String, create: Bool) throws -> Self? {
        guard DuoHistoryGrant.validUid(uid) else { return nil }
        let attributes = Self.attributes(uid)
        var query = attributes
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess {
            guard let data = result as? Data else { return nil }
            return try JSONDecoder().decode(Self.self, from: data)
        }
        guard status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        guard create else { return nil }
        let key = SymmetricKey(size: .bits256)
        var uuid = UUID().uuid
        let keyId = withUnsafeBytes(of: &uuid) { Data($0).base64Url }
        let record = Self(ownerKey: key.withUnsafeBytes { Data($0).base64Url }, ownerKeyId: keyId)
        try record.restore(uid: uid)
        return record
    }

    private static func attributes(_ uid: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.belka.duonest.location-history.owner-key",
            kSecAttrAccount as String: uid
        ]
    }

    func restore(uid: String) throws {
        guard DuoHistoryGrant.validUid(uid), Data(base64Url: ownerKey)?.count == 32,
              Data(base64Url: ownerKeyId)?.count == 16 else { throw CocoaError(.coderInvalidValue) }
        var insert = Self.attributes(uid)
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        insert[kSecValueData as String] = try JSONEncoder().encode(self)
        let inserted = SecItemAdd(insert as CFDictionary, nil)
        if inserted == errSecDuplicateItem, try Self.forAccount(uid, create: false) == self { return }
        guard inserted == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(inserted)) }
    }

    func seal(_ trip: DuoHistoryTrip, uid: String, partner: ((Data) -> DuoLocationCiphertext?)? = nil) throws -> DuoHistoryEnvelope {
        let bytes = try JSONEncoder().encode(trip)
        let owner = try DuoLocationCiphertext.seal(bytes, key: aesKey(), keyId: ownerKeyId,
                                                  aad: context(uid: uid, tripId: trip.tripId))
        return DuoHistoryEnvelope(tripId: trip.tripId, owner: owner, partner: partner?(bytes))
    }

    func open(_ owner: DuoHistoryEnvelope.Owner, uid: String, tripId: String) throws -> String {
        guard UUID(uuidString: tripId)?.uuidString.lowercased() == tripId,
              owner.keyId == ownerKeyId else {
            throw CocoaError(.coderInvalidValue)
        }
        return try owner.open(key: aesKey(), aad: context(uid: uid, tripId: tripId))
    }

    private func aesKey() throws -> SymmetricKey {
        guard let key = Data(base64Url: ownerKey), key.count == 32 else { throw CocoaError(.coderInvalidValue) }
        return SymmetricKey(data: key)
    }

    private func context(uid: String, tripId: String) -> Data {
        Data("duonest.location.history.v2|\(uid)|\(tripId)|\(ownerKeyId)|owner".utf8)
    }
}

extension Data {
    init?(base64Url: String) {
        let standard = base64Url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let missing = (4 - standard.utf8.count % 4) % 4
        guard let decoded = Data(base64Encoded: standard + String(repeating: "=", count: missing)),
              decoded.base64Url == base64Url else { return nil }
        self = decoded
    }

    var base64Url: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
