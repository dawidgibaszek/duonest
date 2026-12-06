import Capacitor
import CoreLocation
import CryptoKit
import OSLog
import Security
import UIKit

@objc(DuoLocationPlugin)
final class DuoLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    static let shared = DuoLocationPlugin()

    private enum FixKind: String {
        case initial, requested
    }

    private struct PendingFix {
        let manager: CLLocationManager
        let grant: LocationSharingGrant
        let credential: String
        let expiry: Date
        let kind: FixKind
        let complete: (UIBackgroundFetchResult) -> Void
        var retried = false
        var checkingFailure = false
        var measurementStartedAt: Date?
        var receivedFix = false
    }

    let identifier = "DuoLocationPlugin"
    let jsName = "DuoLocation"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "historyKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openHistoryTrip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startHistory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopHistory", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "historyStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "createSharingKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importSharingKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSharingKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSharingKeys", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sealSharing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSharing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prepareHistoryRecovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasHistoryKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "newRecoveryRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restoreHistoryRecovery", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureSharingFix", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readSavedLocationPlaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeSavedLocationPlaces", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "locationPushToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

    private lazy var manager: CLLocationManager = {
        let manager = CLLocationManager()
        manager.delegate = self
        return manager
    }()
    private let geocoder = CLGeocoder()
    private let legacyGrantKey = "duonest.location.on-demand-grant"
    private let logger = Logger(subsystem: "com.belka.duonest", category: "location")
    private var permissionCall: (call: CAPPluginCall, id: String, expiresAt: Double, device: LocationDevice)?
    private var locationPushCall: CAPPluginCall?
    private var locationPushTokenData: Data?
    private var monitoringLocationPushes = false
    private var pending: PendingFix?
    private var upload: URLSessionDataTask?
    private var claim: (task: URLSessionDataTask, attempt: UUID, complete: (UIBackgroundFetchResult) -> Void)?
    private var requestLock: LocationRequestLock?
    private var endServiceSession: (() -> Void)?
    private var expiryWork: DispatchWorkItem?

    func restoreSharing() {
        let defaults = UserDefaults.standard
        if !defaults.bool(forKey: "duonest.location.on-demand-migrated") {
            manager.stopMonitoringSignificantLocationChanges()
            UserDefaults(suiteName: "group.com.belka.duonest")?.removeObject(forKey: legacyGrantKey)
            for credential in ["sharing-grant", "device-grant", "movement"] {
                SecItemDelete([kSecClass as String: kSecClassGenericPassword,
                               kSecAttrService as String: "com.belka.duonest.location",
                               kSecAttrAccount as String: credential] as CFDictionary)
            }
            defaults.removeObject(forKey: "duonest.location.opted-in")
            defaults.removeObject(forKey: "duonest.location.last-request-expiry")
            defaults.set(true, forKey: "duonest.location.on-demand-migrated")
        }
        checkSharingExpiry()
        if let grant = LocationSharingGrant.read(), grant.isCurrent {
            monitoringLocationPushes = true
            scheduleExpiry(grant)
        } else {
            // A previous process may have registered with Core Location.
            manager.stopMonitoringLocationPushes()
        }
    }

    func checkSharingExpiry() {
        let grant = LocationSharingGrant.read()
        if grant?.isActive == true { return }
        cancelWork()
        try? grant?.removeDevice()
    }

    func sharingDidBecomeActive() {
        checkSharingExpiry()
        if let grant = LocationSharingGrant.read(), grant.isCurrent { holdServiceSession() }
    }

    @objc func historyKey(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let uid = call.getString("uid"),
                  let key = try? DuoHistoryKey.forAccount(uid, create: call.getBool("create") == true) else {
                call.reject("Klucz historii lokalizacji jest niedostępny.")
                return
            }
            call.resolve(["ownerKeyId": key.ownerKeyId])
        }
    }

    @objc func openHistoryTrip(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid"), let tripId = call.getString("tripId"),
              let envelope = locationEnvelope(call.getObject("owner")) else {
            call.reject("Nieprawidłowe dane zaszyfrowanej podróży.")
            return
        }
        runLocationCrypto(call, errorMessage: "Klucz podróży jest niedostępny lub dane są uszkodzone.") {
            guard let key = try DuoHistoryKey.forAccount(uid, create: false) else {
                throw CocoaError(.coderInvalidValue)
            }
            return ["payload": try key.open(envelope, uid: uid, tripId: tripId)]
        }
    }

    @objc func createSharingKey(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call) else {
            call.reject("Nieprawidłowe dane pary.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się utworzyć klucza udostępniania.") {
            let key = try DuoLocationSharingCrypto.createKey(scope: scope)
            return ["keyId": key.keyId, "transferCode": key.transferCode]
        }
    }

    @objc func importSharingKey(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call), let keyId = call.getString("keyId"),
              let transferCode = call.getString("transferCode") else {
            call.reject("Nieprawidłowe dane klucza udostępniania.")
            return
        }
        runLocationCrypto(call, errorMessage: "Kod nie pasuje do tego klucza udostępniania.") {
            try DuoLocationSharingCrypto.importKey(scope: scope, keyId: keyId, transferCode: transferCode)
            return [:]
        }
    }

    @objc func removeSharingKeys(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid"), let pid = call.getString("pid") else {
            call.reject("Nieprawidłowe dane pary.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się usunąć kluczy udostępniania.") {
            try DuoLocationSharingCrypto.removeKeys(uid: uid, pid: pid)
            return [:]
        }
    }

    @objc func removeSharingKey(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call), let keyId = call.getString("keyId") else {
            call.reject("Nieprawidłowe dane klucza udostępniania.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się usunąć klucza udostępniania.") {
            try DuoLocationSharingCrypto.removeKey(scope: scope, keyId: keyId)
            return [:]
        }
    }

    @objc func sealSharing(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call), let kind = sharingKind(call), let id = call.getString("id"),
              let keyId = call.getString("keyId"), let payload = call.getString("payload") else {
            call.reject("Brak danych do zaszyfrowania.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się zaszyfrować danych lokalizacji.") {
            let envelope = try DuoLocationSharingCrypto.seal(scope: scope, kind: kind, id: id, keyId: keyId, payload: payload)
            return ["keyId": envelope.keyId, "nonce": envelope.nonce, "ciphertext": envelope.ciphertext]
        }
    }

    @objc func openSharing(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call), let kind = sharingKind(call), let id = call.getString("id"),
              let envelope = locationEnvelope(call.getObject("envelope")) else {
            call.reject("Nieprawidłowe dane zaszyfrowanej lokalizacji.")
            return
        }
        runLocationCrypto(call, errorMessage: "Brak klucza lub nie udało się odszyfrować danych lokalizacji.") {
            return ["payload": try DuoLocationSharingCrypto.open(scope: scope, kind: kind, id: id, envelope: envelope)]
        }
    }

    @objc func newRecoveryRequest(_ call: CAPPluginCall) {
        let secret = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0).base64Url }
        call.resolve(["secret": secret, "proof": Data(SHA256.hash(data: Data(secret.utf8))).base64Url])
    }

    @objc func hasHistoryKey(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid") else { call.reject("Brak konta."); return }
        runLocationCrypto(call, errorMessage: "Nie udało się sprawdzić klucza historii.") {
            ["available": try DuoHistoryKey.forAccount(uid, create: false) != nil]
        }
    }

    private func recoveryContext(uid: String, pid: String, id: String, keyId: String) -> Data {
        Data("duonest.location.recovery.v1|\(uid)|\(pid)|\(id)|\(keyId)".utf8)
    }

    @objc func prepareHistoryRecovery(_ call: CAPPluginCall) {
        guard let scope = sharingScope(call), let uid = call.getString("uid"), let pid = call.getString("pid"),
              let id = call.getString("id"), let keyId = call.getString("keyId") else {
            call.reject("Brak danych odzyskiwania.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się przygotować kodu odzyskiwania.") {
            guard let owner = try DuoHistoryKey.forAccount(uid, create: true) else { throw CocoaError(.coderInvalidValue) }
            let code = SymmetricKey(size: .bits256)
            let context = self.recoveryContext(uid: uid, pid: pid, id: id, keyId: owner.ownerKeyId)
            let inner = try DuoLocationCiphertext.seal(Data(owner.ownerKey.utf8), key: code, keyId: owner.ownerKeyId, aad: context)
            let payload = String(decoding: try JSONEncoder().encode(inner), as: UTF8.self)
            let outer = try DuoLocationSharingCrypto.seal(scope: scope, kind: .recovery, id: id, keyId: keyId, payload: payload)
            return ["code": code.withUnsafeBytes { Data($0).base64Url },
                    "envelope": ["keyId": outer.keyId, "nonce": outer.nonce, "ciphertext": outer.ciphertext]]
        }
    }

    @objc func restoreHistoryRecovery(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid"), let pid = call.getString("pid"), let id = call.getString("id"),
              let code = call.getString("code").flatMap({ Data(base64Url: $0) }), code.count == 32,
              let envelope = locationEnvelope(call.getObject("envelope")) else {
            call.reject("Nieprawidłowe dane odzyskiwania.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się odzyskać klucza historii.") {
            let context = self.recoveryContext(uid: uid, pid: pid, id: id, keyId: envelope.keyId)
            let value = try envelope.open(key: SymmetricKey(data: code), aad: context)
            try DuoHistoryKey(ownerKey: value, ownerKeyId: envelope.keyId).restore(uid: uid)
            return [:]
        }
    }

    @objc func captureSharingFix(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            DuoForegroundLocation.shared.capture { result in
                switch result {
                case .success(let fix):
                    call.resolve([
                        "latitude": fix.coordinate.latitude,
                        "longitude": fix.coordinate.longitude,
                        "accuracy": fix.horizontalAccuracy,
                        "capturedAt": (fix.timestamp.timeIntervalSince1970 * 1000).rounded(.down)
                    ])
                case .failure(let failure):
                    call.reject(failure.message)
                }
            }
        }
    }

    @objc func readSavedLocationPlaces(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid") else {
            call.reject("Brak konta.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się odczytać zapisanych miejsc.") {
            return ["payload": try DuoSavedLocationPlaces.read(uid: uid)]
        }
    }

    @objc func writeSavedLocationPlaces(_ call: CAPPluginCall) {
        guard let uid = call.getString("uid"), let payload = call.getString("payload") else {
            call.reject("Brak danych zapisanych miejsc.")
            return
        }
        runLocationCrypto(call, errorMessage: "Nie udało się zapisać miejsc na urządzeniu.") {
            try DuoSavedLocationPlaces.write(uid: uid, payload: payload)
            return [:]
        }
    }

    private func sharingScope(_ call: CAPPluginCall) -> DuoLocationSharingScope? {
        guard let uid = call.getString("uid"), let pid = call.getString("pid"),
              let senderUid = call.getString("senderUid"), let recipientUid = call.getString("recipientUid") else { return nil }
        return DuoLocationSharingScope(uid: uid, pid: pid, senderUid: senderUid, recipientUid: recipientUid)
    }

    private func sharingKind(_ call: CAPPluginCall) -> DuoLocationSharingKind? {
        call.getString("kind").flatMap(DuoLocationSharingKind.init(rawValue:))
    }

    private func locationEnvelope(_ payload: JSObject?) -> DuoLocationCiphertext? {
        guard let payload, payload.count == 3, let keyId = payload["keyId"] as? String,
              let nonce = payload["nonce"] as? String, let ciphertext = payload["ciphertext"] as? String else { return nil }
        return DuoLocationCiphertext(keyId: keyId, nonce: nonce, ciphertext: ciphertext)
    }

    private func runLocationCrypto(_ call: CAPPluginCall, errorMessage: String, work: @escaping () throws -> JSObject) {
        locationCryptoQueue.async {
            do {
                let result = try work()
                DispatchQueue.main.async { call.resolve(result) }
            } catch {
                DispatchQueue.main.async { call.reject(errorMessage) }
            }
        }
    }

    @objc func startHistory(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let uid = call.getString("uid"), let token = call.getString("token"),
                  let endpoint = call.getString("endpoint"), let expiresAt = call.getDouble("expiresAt"),
                  let profile = call.getString("profile"), let ownerKeyId = call.getString("ownerKeyId"),
                  let key = try? DuoHistoryKey.forAccount(uid, create: false), key.ownerKeyId == ownerKeyId else {
                call.reject("Brak prawidłowej sesji i klucza historii lokalizacji.")
                return
            }
            let tripSharing: DuoHistoryTripSharing?
            if let configuration = call.getObject("tripSharing") {
                guard let pid = configuration["pid"] as? String, let senderUid = configuration["senderUid"] as? String,
                      let recipientUid = configuration["recipientUid"] as? String, let keyId = configuration["keyId"] as? String else {
                    call.reject("Brak danych automatycznego udostępniania podróży.")
                    return
                }
                tripSharing = DuoHistoryTripSharing(pid: pid, senderUid: senderUid, recipientUid: recipientUid, keyId: keyId)
            } else {
                tripSharing = nil
            }
            guard let grant = DuoHistoryGrant(uid: uid, token: token, endpoint: endpoint, expiresAt: expiresAt,
                                              profile: profile, ownerKeyId: ownerKeyId, tripSharing: tripSharing) else {
                call.reject("Nieprawidłowa sesja historii lokalizacji.")
                return
            }
            DuoLocationHistory.shared.start(grant) { message in
                if let message { call.reject(message) }
                else { call.resolve() }
            }
        }
    }

    @objc func stopHistory(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let history = DuoLocationHistory.shared
            if let expected = call.getDouble("expectedExpiresAt"), history.status["expiresAt"] as? Double != expected {
                call.resolve()
                return
            }
            do {
                try history.stop()
                call.resolve()
            } catch {
                call.reject("Nie udało się usunąć lokalnej kolejki historii lokalizacji.")
            }
        }
    }

    @objc func historyStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(DuoLocationHistory.shared.status) }
    }

    private let locationCryptoQueue = DispatchQueue(label: "com.belka.duonest.location.crypto", qos: .userInitiated)

    private func holdServiceSession() {
        guard manager.authorizationStatus == .authorizedAlways,
              UIApplication.shared.applicationState != .background, endServiceSession == nil else { return }
        if #available(iOS 18.0, *) {
            let session = CLServiceSession(authorization: .always)
            endServiceSession = { session.invalidate() }
        }
    }

    private func scheduleExpiry(_ grant: LocationSharingGrant) {
        expiryWork?.cancel()
        expiryWork = nil
        guard grant.expiresAt != LocationSharingGrant.continuousExpiry else { return }
        let work = DispatchWorkItem { [weak self] in
            guard let self, LocationSharingGrant.read() == grant else { return }
            if grant.isActive { self.scheduleExpiry(grant) }
            else {
                self.cancelWork()
                try? grant.removeDevice()
            }
        }
        expiryWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + min(86_400, max(0, grant.expiry.timeIntervalSinceNow)), execute: work)
    }

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = call.getString("grantId"), LocationPushRequest.isRequestIdentifier(id),
                  let expiresAt = call.getDouble("sessionExpiresAt"),
                  let uid = call.getString("userId"), let secret = call.getString("deviceSecret") else {
                call.reject("Brak sesji udostępniania.")
                return
            }
            let device = LocationDevice(userId: uid, secret: secret)
            guard device.bearer != nil else {
                call.reject("Brak danych urządzenia do udostępniania lokalizacji.")
                return
            }
            self.checkSharingExpiry()
            guard LocationPushRequest.futureDate(expiresAt) != nil else {
                call.reject("Sesja udostępniania wygasła.")
                return
            }
            guard self.permissionCall == nil else {
                call.reject("Trwa prośba o dostęp do lokalizacji.")
                return
            }
            if let previous = LocationSharingGrant.read(), previous.id != id || previous.device?.userId != uid {
                do { try LocationSharingGrant.remove() }
                catch {
                    self.cancelWork()
                    call.reject("Nie udało się zamknąć poprzedniej sesji lokalizacji.")
                    return
                }
                self.cancelWork()
            }
            switch self.manager.authorizationStatus {
            case .authorizedAlways, .authorizedWhenInUse: self.activate(call, id: id, expiresAt: expiresAt, device: device)
            case .notDetermined:
                guard call.getBool("requestBackground") == true else {
                    call.reject("Zezwól na lokalizację w ustawieniach telefonu.")
                    return
                }
                self.permissionCall = (call, id, expiresAt, device)
                self.manager.requestWhenInUseAuthorization()
            default: call.reject("Włącz dostęp do lokalizacji w ustawieniach telefonu.")
            }
        }
    }

    private func activate(_ call: CAPPluginCall, id: String, expiresAt: Double, device: LocationDevice) {
        guard LocationPushRequest.futureDate(expiresAt) != nil else {
            call.reject("Sesja udostępniania wygasła.")
            return
        }
        let previous = LocationSharingGrant.read()
        let grant: LocationSharingGrant
        if let previous, previous.id == id, previous.expiresAt == expiresAt, previous.device == device {
            grant = previous
        } else {
            grant = LocationSharingGrant(id: id, expiresAt: expiresAt, deviceAccount: UUID())
            do {
                try grant.save(device: device)
            }
            catch {
                call.reject("Nie udało się zapisać sesji lokalizacji.")
                return
            }
            cancelWork()
            try? previous?.removeDevice()
        }
        UserDefaults.standard.removeObject(forKey: legacyGrantKey)
        scheduleExpiry(grant)
        holdServiceSession()
        if let credential = call.getString("initialCredential"), let expiry = call.getDouble("initialExpiresAt"),
           pending?.kind != .requested, pending?.credential != credential {
            finishRequest(.noData)
            requestFix(grant: grant, credential: credential, expiry: expiry, kind: .initial) { _ in }
        }
        if manager.authorizationStatus == .authorizedWhenInUse && call.getBool("requestBackground") == true {
            manager.requestAlwaysAuthorization()
        }
        call.resolve()
    }

    @objc func locationPushToken(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.checkSharingExpiry()
            guard let grant = LocationSharingGrant.read(), grant.isCurrent else { call.resolve(); return }
            guard self.manager.authorizationStatus == .authorizedAlways else {
                call.resolve(["grantId": grant.id, "token": NSNull()])
                return
            }
            if let data = self.locationPushTokenData {
                self.resolvePushToken(call, grant: grant, data: data)
                return
            }
            guard self.locationPushCall == nil else { call.resolve(); return }
            self.locationPushCall = call
            self.monitoringLocationPushes = true
            self.manager.startMonitoringLocationPushes { data, error in
                DispatchQueue.main.async {
                    guard self.locationPushCall === call else { return }
                    self.locationPushCall = nil
                    guard self.manager.authorizationStatus == .authorizedAlways,
                          grant.isCurrent else {
                        self.stopPushMonitoring()
                        call.resolve()
                        return
                    }
                    guard let data, !data.isEmpty else {
                        let code = error.map { ($0 as NSError).code } ?? 0
                        self.logger.warning("Location Push registration failed (code \(code, privacy: .public))")
                        self.stopPushMonitoring()
                        call.resolve()
                        return
                    }
                    self.locationPushTokenData = data
                    self.resolvePushToken(call, grant: grant, data: data)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + min(10, max(0, grant.expiry.timeIntervalSinceNow))) {
                guard self.locationPushCall === call else { return }
                self.stopPushMonitoring()
            }
        }
    }

    private func resolvePushToken(_ call: CAPPluginCall, grant: LocationSharingGrant, data: Data) {
        call.resolve(["grantId": grant.id, "token": data.map { String(format: "%02x", $0) }.joined()])
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.checkSharingExpiry()
            let grant = LocationSharingGrant.read()
            let permission: String
            switch self.manager.authorizationStatus {
            case .authorizedAlways: permission = "always"
            case .authorizedWhenInUse: permission = "whenInUse"
            case .denied, .restricted: permission = "denied"
            default: permission = "prompt"
            }
            let device = grant?.isActive == true ? grant?.device : nil
            var result: [String: Any] = [
                "active": device != nil && (permission == "always" || permission == "whenInUse"),
                "grantId": grant?.isActive == true ? grant?.id ?? "" : "",
                "revokeGrantId": grant?.id ?? UserDefaults.standard.string(forKey: self.legacyGrantKey) ?? "",
                "movement": false,
                "permission": permission
            ]
            if let device { result["deviceSecret"] = device.secret }
            call.resolve(result)
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let url = URL(string: UIApplication.openSettingsURLString) else {
                call.reject("Nie udało się otworzyć ustawień aplikacji.")
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                if opened { call.resolve() }
                else { call.reject("Nie udało się otworzyć ustawień aplikacji.") }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.permissionCall?.call.reject("Anulowano dostęp do lokalizacji.")
            self.permissionCall = nil
            UserDefaults.standard.removeObject(forKey: self.legacyGrantKey)
            do {
                try LocationSharingGrant.remove()
                self.cancelWork()
                call.resolve()
            } catch {
                self.cancelWork()
                call.reject("Nie udało się zamknąć sesji lokalizacji.")
            }
        }
    }

    func receiveRequest(_ payload: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
        guard payload["action"] as? String == "duo_location_request" else { return false }
        DispatchQueue.main.async {
            self.checkSharingExpiry()
            guard self.requestLock == nil, let push = LocationPushRequest(payload),
                  let grant = LocationSharingGrant.read(), grant.isCurrent,
                  let lock = LocationRequestLock() else {
                completion(.noData)
                return
            }
            let attempt = UUID()
            let deadline = min(push.expiry, Date().addingTimeInterval(24))
            guard let task = LocationUpload.claim(push, grant: grant, completion: { claim in
                guard self.claim?.attempt == attempt else { return }
                self.claim = nil
                guard let claim, grant.isCurrent else {
                    self.requestLock = nil
                    completion(.noData)
                    return
                }
                self.finishRequest(.noData)
                self.requestFix(grant: grant, credential: claim.credential,
                                expiry: min(deadline.timeIntervalSince1970 * 1000, claim.expiresAt),
                                kind: .requested) { result in
                    self.requestLock = nil
                    completion(result)
                }
            }) else { completion(.noData); return }
            self.requestLock = lock
            self.claim = (task, attempt, completion)
            task.resume()
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, deadline.timeIntervalSinceNow)) {
                if self.claim?.attempt == attempt { self.cancelClaim() }
            }
        }
        return true
    }

    private var canRequestLocation: Bool {
        manager.authorizationStatus == .authorizedAlways ||
            (manager.authorizationStatus == .authorizedWhenInUse && UIApplication.shared.applicationState != .background)
    }

    private func requestFix(grant: LocationSharingGrant, credential: String, expiry: Double, kind: FixKind,
                            completion: @escaping (UIBackgroundFetchResult) -> Void) {
        guard grant.isCurrent, let expiration = LocationPushRequest.futureDate(expiry),
              !credential.isEmpty, pending == nil, kind == .requested || canRequestLocation else {
            completion(.noData)
            return
        }
        let deadline = min(grant.expiry, expiration, Date().addingTimeInterval(24))
        guard deadline > Date() else { completion(.noData); return }
        let fixManager = CLLocationManager()
        fixManager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        pending = PendingFix(manager: fixManager, grant: grant, credential: credential, expiry: deadline,
                             kind: kind, complete: completion)
        if kind == .initial {
            fixManager.delegate = self
            fixManager.requestLocation()
        } else {
            LocationUpload.checkServices { enabled in
                guard let pending = self.pending, pending.manager === fixManager, !pending.checkingFailure else { return }
                guard self.isCurrent(pending) else { self.finishRequest(.noData); return }
                guard enabled, self.canRequestLocation else {
                    self.sendFailure(enabled ? .permissionDenied : .servicesDisabled, pending: pending)
                    return
                }
                fixManager.allowsBackgroundLocationUpdates = self.manager.authorizationStatus == .authorizedAlways
                fixManager.delegate = self
                self.pending?.measurementStartedAt = Date()
                fixManager.startUpdatingLocation()
            }
            // Leave time to send a terminal status before the credential expires.
            DispatchQueue.main.asyncAfter(deadline: .now() + max(0, deadline.timeIntervalSinceNow - 5)) {
                guard let pending = self.pending, pending.manager === fixManager, !pending.receivedFix, self.upload == nil else { return }
                self.reportFailure(pending)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, deadline.timeIntervalSinceNow)) { [weak self, weak fixManager] in
            guard let self, let fixManager, self.pending?.manager === fixManager else { return }
            self.finishRequest(.noData)
        }
    }

    private func isCurrent(_ fix: PendingFix) -> Bool {
        pending?.manager === fix.manager && fix.expiry > Date() && fix.grant.isCurrent
    }

    private func retryInitialFix(_ fix: PendingFix) -> Bool {
        guard fix.kind == .initial, !fix.retried, upload == nil else { return false }
        pending?.retried = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            guard self.isCurrent(fix), self.canRequestLocation, UIApplication.shared.applicationState != .background else { return }
            fix.manager.requestLocation()
        }
        return true
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager === self.manager else {
            if let pending, pending.manager === manager, upload == nil, !canRequestLocation { reportFailure(pending) }
            return
        }
        checkSharingExpiry()
        let status = manager.authorizationStatus
        if status == .authorizedAlways {
            if LocationSharingGrant.read()?.isCurrent == true { holdServiceSession() }
        } else {
            stopPushMonitoring()
            endServiceSession?()
            endServiceSession = nil
        }
        if let pending, upload == nil, !canRequestLocation { reportFailure(pending) }
        guard status != .notDetermined, let permissionCall else { return }
        let (call, id, expiry, device) = permissionCall
        self.permissionCall = nil
        if status == .authorizedAlways || status == .authorizedWhenInUse {
            activate(call, id: id, expiresAt: expiry, device: device)
        } else {
            call.reject("Włącz dostęp do lokalizacji w ustawieniach telefonu.")
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard let pending, pending.manager === manager, upload == nil, !pending.checkingFailure else { return }
        guard isCurrent(pending) else { finishRequest(.noData); return }
        let code = (error as NSError).code
        logger.warning("Core Location failed (kind \(pending.kind.rawValue, privacy: .public), code \(code, privacy: .public))")
        if (error as? CLError)?.code == .locationUnknown {
            if pending.kind == .requested || retryInitialFix(pending) { return }
        }
        reportFailure(pending)
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let pending, pending.manager === manager, upload == nil, !pending.checkingFailure, !pending.receivedFix else { return }
        guard isCurrent(pending) else { finishRequest(.noData); return }
        guard canRequestLocation else { reportFailure(pending); return }
        guard let fix = locations.last(where: { LocationUpload.isUsableFix($0, since: pending.measurementStartedAt) }) else {
            if pending.kind == .requested || retryInitialFix(pending) { return }
            reportFailure(pending)
            return
        }
        self.pending?.receivedFix = true
        manager.delegate = nil
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        geocoder.reverseGeocodeLocation(fix, preferredLocale: Locale(identifier: "pl_PL")) { [weak self] places, _ in
            DispatchQueue.main.async { self?.send(fix, place: places?.first, pending: pending) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            self?.send(fix, place: nil, pending: pending)
        }
    }

    private func send(_ fix: CLLocation, place: CLPlacemark?, pending: PendingFix) {
        guard let current = self.pending, current.manager === pending.manager, !current.checkingFailure, upload == nil else { return }
        guard isCurrent(pending) else { finishRequest(.noData); return }
        guard canRequestLocation else { reportFailure(pending); return }
        send(LocationUpload.request(fix, place: place, credential: pending.credential), pending: pending)
    }

    private func reportFailure(_ pending: PendingFix) {
        guard self.pending?.checkingFailure == false, upload == nil else { return }
        guard isCurrent(pending) else { finishRequest(.noData); return }
        guard pending.kind == .requested else { finishRequest(.failed); return }
        self.pending?.checkingFailure = true
        pending.manager.delegate = nil
        pending.manager.stopUpdatingLocation()
        pending.manager.allowsBackgroundLocationUpdates = false
        geocoder.cancelGeocode()
        LocationUpload.checkServices { enabled in
            guard self.pending?.manager === pending.manager else { return }
            let failure: LocationUpload.Failure = !enabled ? .servicesDisabled :
                (self.canRequestLocation ? .unavailable : .permissionDenied)
            self.sendFailure(failure, pending: pending)
        }
    }

    private func sendFailure(_ failure: LocationUpload.Failure, pending: PendingFix) {
        guard isCurrent(pending) else { finishRequest(.noData); return }
        send(LocationUpload.request(failure: failure, credential: pending.credential), pending: pending)
    }

    private func send(_ update: URLRequest?, pending: PendingFix) {
        guard upload == nil else { return }
        guard let request = update else {
            finishRequest(.failed)
            return
        }
        upload = URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            DispatchQueue.main.async {
                guard let self, self.pending?.manager === pending.manager else { return }
                guard self.isCurrent(pending) else { self.finishRequest(.noData); return }
                switch LocationUpload.logResult(data: data, response: response, error: error,
                                                kind: pending.kind.rawValue, logger: self.logger) {
                case .saved: self.finishRequest(.newData)
                case .skipped: self.finishRequest(.noData)
                case .failed: self.finishRequest(.failed)
                }
            }
        }
        upload?.resume()
    }

    private func finishRequest(_ result: UIBackgroundFetchResult) {
        guard let pending else { return }
        self.pending = nil
        pending.manager.delegate = nil
        pending.manager.stopUpdatingLocation()
        pending.manager.allowsBackgroundLocationUpdates = false
        geocoder.cancelGeocode()
        upload?.cancel()
        upload = nil
        pending.complete(result)
    }

    private func stopPushMonitoring() {
        if monitoringLocationPushes { manager.stopMonitoringLocationPushes() }
        monitoringLocationPushes = false
        locationPushTokenData = nil
        let call = locationPushCall
        locationPushCall = nil
        call?.resolve()
    }

    private func cancelWork() {
        expiryWork?.cancel()
        expiryWork = nil
        endServiceSession?()
        endServiceSession = nil
        stopPushMonitoring()
        cancelClaim()
        finishRequest(.noData)
    }

    private func cancelClaim() {
        let claim = self.claim
        self.claim = nil
        claim?.task.cancel()
        if claim != nil { requestLock = nil }
        claim?.complete(.noData)
    }
}
