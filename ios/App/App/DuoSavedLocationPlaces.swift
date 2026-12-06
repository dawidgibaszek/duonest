import Foundation
import Security

enum DuoSavedLocationPlaces {
    private static let maximumBytes = 32 * 1024

    static func read(uid: String) throws -> String {
        var attributes = try query(uid)
        attributes[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &result)
        if status == errSecItemNotFound { return "[]" }
        guard status == errSecSuccess else { throw error(status) }
        guard let data = result as? Data, data.count < maximumBytes,
              let payload = String(data: data, encoding: .utf8) else { throw CocoaError(.coderInvalidValue) }
        return payload
    }

    static func write(uid: String, payload: String) throws {
        guard payload.utf8.count < maximumBytes else { throw CocoaError(.coderInvalidValue) }
        let data = Data(payload.utf8)
        guard let places = try JSONSerialization.jsonObject(with: data) as? [Any] else {
            throw CocoaError(.coderInvalidValue)
        }
        let attributes = try query(uid)
        if places.isEmpty {
            let status = SecItemDelete(attributes as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw error(status) }
            return
        }
        let values = [kSecValueData as String: data]
        let status = SecItemUpdate(attributes as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            var inserted = attributes
            inserted[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            inserted[kSecValueData as String] = data
            let added = SecItemAdd(inserted as CFDictionary, nil)
            guard added == errSecSuccess else { throw error(added) }
        } else if status != errSecSuccess {
            throw error(status)
        }
    }

    private static func query(_ uid: String) throws -> [String: Any] {
        let validUid = (1...128).contains(uid.utf8.count) && uid != "." && uid != ".." && uid.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 46 || $0 == 95
        }
        guard validUid else { throw CocoaError(.coderInvalidValue) }
        return [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: "com.belka.duonest.location-saved-places",
                kSecAttrAccount as String: uid,
                kSecAttrSynchronizable as String: false]
    }

    private static func error(_ status: OSStatus) -> NSError {
        NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
}
