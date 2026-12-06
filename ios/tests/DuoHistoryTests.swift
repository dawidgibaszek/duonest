import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

// macOS: swiftc ios/App/App/DuoHistory{Trip,Store,Crypto}.swift ios/App/App/DuoLocationSharingCrypto.swift ios/tests/DuoHistoryTests.swift -o /tmp/duo-history-tests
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

        #if canImport(CryptoKit)
        try checkCiphertext(complete)
        try checkPairCiphertext()
        try checkAutomaticSharing(complete)
        #endif
    }

    #if canImport(CryptoKit)
    private static func checkCiphertext(_ trip: DuoHistoryTrip) throws {
        let key = DuoHistoryKey(ownerKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", ownerKeyId: "AAAAAAAAAAAAAAAAAAAAAA")
        let uid = "synthetic"
        let result = try key.seal(trip, uid: uid)
        let serialized = try JSONSerialization.jsonObject(with: JSONEncoder().encode(result)) as? [String: Any]
        precondition(Set(serialized?.keys.map { $0 } ?? []) == ["version", "tripId", "owner"])
        precondition(result.version == 2 && result.tripId == trip.tripId)
        let nonce = try AES.GCM.Nonce(data: decode(result.owner.nonce))
        let sealed = decode(result.owner.ciphertext)
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
        let aes = SymmetricKey(data: Data(repeating: 0, count: 32))
        let context = "duonest.location.history.v2|\(uid)|\(trip.tripId)|\(key.ownerKeyId)"
        let opened = try AES.GCM.open(box, using: aes, authenticating: Data("\(context)|owner".utf8))
        let restored = try JSONDecoder().decode(DuoHistoryTrip.self, from: opened)
        precondition(restored.tripId == trip.tripId && restored.points.count == trip.points.count)
        precondition((try? AES.GCM.open(box, using: aes, authenticating: Data("\(context)|partner".utf8))) == nil)
        let nativeOpened = try key.open(result.owner, uid: uid, tripId: trip.tripId)
        precondition(Data(nativeOpened.utf8) == opened)
        precondition((try? key.open(result.owner, uid: "other", tripId: trip.tripId)) == nil)
        precondition((try? key.open(result.owner, uid: uid, tripId: UUID().uuidString.lowercased())) == nil)
    }

    private static func checkPairCiphertext() throws {
        let recipient = DuoLocationSharingScope(uid: "bob", pid: "pair-a", senderUid: "alice", recipientUid: "bob")!
        let wrongPair = DuoLocationSharingScope(uid: "bob", pid: "pair-b", senderUid: "alice", recipientUid: "bob")!
        let wrongDirection = DuoLocationSharingScope(uid: "alice", pid: "pair-a", senderUid: "bob", recipientUid: "alice")!
        precondition(recipient.isRecipient && !recipient.isSender)
        precondition(DuoLocationSharingScope(uid: "bob", pid: "pair|a", senderUid: "alice", recipientUid: "bob") == nil)
        precondition(DuoLocationSharingScope(uid: "eve", pid: "pair-a", senderUid: "alice", recipientUid: "bob") == nil)
        let rawKey = Data(repeating: 0, count: 32)
        let aes = SymmetricKey(data: rawKey)
        let keyId = DuoLocationSharingCrypto.identifier(rawKey)
        precondition(keyId == "Zmh6rfhivXdsj8GLjp-OIA")
        let id = "2b668de2-18e5-4cfb-9bb7-3df463ba0839"
        let nodeVector = DuoLocationCiphertext(keyId: keyId, nonce: "AAAAAAAAAAAAAAAA",
                                              ciphertext: "tYUsXDkJHxtjK-fpi9-_dB0OZKND004R85jH80KbWNf0LBAGGa-lcDhdx2o")
        let expected = "{\"latitude\":1,\"longitude\":2}"
        let aad = recipient.context(kind: .fix, id: id, keyId: keyId)!
        let opened = try nodeVector.open(key: aes, aad: aad)
        precondition(opened == expected)
        for context in [wrongPair.context(kind: .fix, id: id, keyId: keyId),
                        wrongDirection.context(kind: .fix, id: id, keyId: keyId),
                        recipient.context(kind: .trip, id: id, keyId: keyId)] {
            precondition((try? nodeVector.open(key: aes, aad: context!)) == nil)
        }
        let local = try DuoLocationCiphertext.seal(Data(expected.utf8), key: aes, keyId: keyId, aad: aad)
        let localOpened = try local.open(key: aes, aad: aad)
        precondition(localOpened == expected)
    }

    private static func checkAutomaticSharing(_ trip: DuoHistoryTrip) throws {
        let owner = DuoHistoryKey(ownerKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", ownerKeyId: "AAAAAAAAAAAAAAAAAAAAAA")
        let rawPairKey = Data(repeating: 3, count: 32)
        let pairKey = SymmetricKey(data: rawPairKey)
        let keyId = DuoLocationSharingCrypto.identifier(rawPairKey)
        let metadata = DuoHistoryTripSharing(pid: "pair-a", senderUid: "alice", recipientUid: "bob", keyId: keyId)
        let outgoing = metadata.scope(uid: "alice")!
        let incoming = DuoLocationSharingScope(uid: "bob", pid: "pair-a", senderUid: "alice", recipientUid: "bob")!
        precondition(metadata.scope(uid: "bob") == nil)
        let assembled = try owner.seal(trip, uid: "alice") { bytes in
            let aad = outgoing.context(kind: .trip, id: trip.tripId, keyId: keyId)!
            return try? DuoLocationCiphertext.seal(bytes, key: pairKey, keyId: keyId, aad: aad)
        }
        let packet = try JSONSerialization.jsonObject(with: JSONEncoder().encode(assembled)) as? [String: Any]
        precondition(Set(packet?.keys.map { $0 } ?? []) == ["version", "tripId", "owner", "partner"])
        let mine = try owner.open(assembled.owner, uid: "alice", tripId: trip.tripId)
        let theirs = try assembled.partner!.open(key: pairKey, aad: incoming.context(kind: .trip, id: trip.tripId, keyId: keyId)!)
        precondition(mine == theirs)
        let missingAlias = try owner.seal(trip, uid: "alice", partner: { _ in nil })
        precondition(missingAlias.partner == nil)

        let expiresAt = Date(timeIntervalSinceNow: 60).timeIntervalSince1970 * 1000
        let grant = DuoHistoryGrant(uid: "alice", token: String(repeating: "a", count: 43),
                                    endpoint: "https://duonestapp.pl/api/location/history/upload", expiresAt: expiresAt,
                                    profile: "balanced", ownerKeyId: owner.ownerKeyId, tripSharing: metadata)!
        let grantBytes = try JSONEncoder().encode(grant)
        let restored = try JSONDecoder().decode(DuoHistoryGrant.self, from: grantBytes)
        precondition(restored == grant)
        var old = try JSONSerialization.jsonObject(with: grantBytes) as! [String: Any]
        old.removeValue(forKey: "tripSharing")
        let legacyGrant = try JSONDecoder().decode(DuoHistoryGrant.self, from: JSONSerialization.data(withJSONObject: old))
        precondition(legacyGrant.tripSharing == nil)
    }

    private static func decode(_ base64Url: String) -> Data {
        let standard = base64Url.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let missing = (4 - standard.utf8.count % 4) % 4
        return Data(base64Encoded: standard + String(repeating: "=", count: missing))!
    }
    #endif
}
