import Capacitor
import CoreLocation
import Security
import UIKit

@objc(DuoLocationPlugin)
final class DuoLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    static let shared = DuoLocationPlugin()

    let identifier = "DuoLocationPlugin"
    let jsName = "DuoLocation"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]

    private lazy var manager: CLLocationManager = {
        let manager = CLLocationManager()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        return manager
    }()
    private let geocoder = CLGeocoder()
    private let grantKey = "duonest.location.on-demand-grant"
    private var permissionCall: CAPPluginCall?
    private var pending: (credential: String, complete: (UIBackgroundFetchResult) -> Void)?
    private var upload: URLSessionDataTask?

    // Remove the credential left by versions that uploaded continuous updates.
    func migrateSharing() {
        guard UserDefaults.standard.bool(forKey: "duonest.location.opted-in") else { return }
        manager.stopMonitoringSignificantLocationChanges()
        SecItemDelete([kSecClass as String: kSecClassGenericPassword,
                       kSecAttrService as String: "com.belka.duonest.location",
                       kSecAttrAccount as String: "sharing-grant"] as CFDictionary)
        UserDefaults.standard.removeObject(forKey: "duonest.location.opted-in")
    }

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let grant = call.getString("grantId"), !grant.isEmpty else {
                call.reject("Brak sesji udostępniania.")
                return
            }
            switch self.manager.authorizationStatus {
            case .authorizedAlways, .authorizedWhenInUse: self.activate(call, grant: grant)
            case .notDetermined:
                guard self.permissionCall == nil else { call.reject("Trwa prośba o dostęp do lokalizacji."); return }
                self.permissionCall = call
                self.manager.requestWhenInUseAuthorization()
            default: call.reject("Włącz dostęp do lokalizacji w ustawieniach telefonu.")
            }
        }
    }

    private func activate(_ call: CAPPluginCall, grant: String) {
        if UserDefaults.standard.string(forKey: grantKey) != grant { finishRequest(.noData) }
        UserDefaults.standard.set(grant, forKey: grantKey)
        if let credential = call.getString("initialCredential"), let expiry = call.getDouble("initialExpiresAt") {
            requestFix(credential: credential, expiry: expiry, background: false) { _ in }
        }
        if manager.authorizationStatus == .authorizedWhenInUse && call.getBool("requestBackground") == true {
            manager.requestAlwaysAuthorization()
        }
        call.resolve()
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let permission: String
            switch self.manager.authorizationStatus {
            case .authorizedAlways: permission = "always"
            case .authorizedWhenInUse: permission = "whenInUse"
            case .denied, .restricted: permission = "denied"
            default: permission = "prompt"
            }
            call.resolve([
                "active": UserDefaults.standard.string(forKey: self.grantKey) != nil &&
                    (permission == "always" || permission == "whenInUse"),
                "permission": permission
            ])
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
            self.permissionCall?.reject("Anulowano dostęp do lokalizacji.")
            self.permissionCall = nil
            UserDefaults.standard.removeObject(forKey: self.grantKey)
            self.finishRequest(.noData)
            call.resolve()
        }
    }

    func receiveRequest(_ payload: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
        guard payload["action"] as? String == "duo_location_request" else { return false }
        DispatchQueue.main.async {
            guard let grant = payload["grantId"] as? String,
                  grant == UserDefaults.standard.string(forKey: self.grantKey),
                  let credential = payload["credential"] as? String,
                  let rawExpiry = payload["expiresAt"] as? String, let expiry = Double(rawExpiry), expiry.isFinite,
                  expiry > UserDefaults.standard.double(forKey: "duonest.location.last-request-expiry"),
                  self.pending == nil,
                  self.manager.authorizationStatus == .authorizedAlways ||
                    (self.manager.authorizationStatus == .authorizedWhenInUse && UIApplication.shared.applicationState == .active) else {
                completion(.noData)
                return
            }
            guard expiry / 1000 > Date().timeIntervalSince1970 else { completion(.noData); return }
            UserDefaults.standard.set(expiry, forKey: "duonest.location.last-request-expiry")
            self.requestFix(credential: credential, expiry: expiry, background: true, completion: completion)
        }
        return true
    }

    private func requestFix(credential: String, expiry: Double, background: Bool, completion: @escaping (UIBackgroundFetchResult) -> Void) {
        let remaining = expiry / 1000 - Date().timeIntervalSince1970
        guard remaining.isFinite, remaining > 0, pending == nil else { completion(.noData); return }
        pending = (credential, completion)
        manager.allowsBackgroundLocationUpdates = background && manager.authorizationStatus == .authorizedAlways
        manager.requestLocation()
        DispatchQueue.main.asyncAfter(deadline: .now() + min(24, remaining)) {
            if self.pending?.credential == credential { self.finishRequest(.noData) }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .denied || status == .restricted { finishRequest(.noData) }
        guard status != .notDetermined, let call = permissionCall else { return }
        permissionCall = nil
        if (status == .authorizedAlways || status == .authorizedWhenInUse), let grant = call.getString("grantId") {
            activate(call, grant: grant)
        } else {
            call.reject("Włącz dostęp do lokalizacji w ustawieniach telefonu.")
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        finishRequest(.failed)
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let pending, let fix = locations.last, fix.horizontalAccuracy >= 0,
              abs(fix.timestamp.timeIntervalSinceNow) < 60 else { finishRequest(.noData); return }
        geocoder.reverseGeocodeLocation(fix, preferredLocale: Locale(identifier: "pl_PL")) { [weak self] places, _ in
            DispatchQueue.main.async {
                self?.send(fix, place: places?.first, credential: pending.credential)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            self?.send(fix, place: nil, credential: pending.credential)
        }
    }

    private func send(_ fix: CLLocation, place: CLPlacemark?, credential: String) {
        guard pending?.credential == credential, upload == nil else { return }
        let body: [String: Any] = [
            "latitude": fix.coordinate.latitude,
            "longitude": fix.coordinate.longitude,
            "accuracy": fix.horizontalAccuracy,
            "captured_at": fix.timestamp.timeIntervalSince1970 * 1000,
            "address": ["street": place?.thoroughfare ?? "", "number": place?.subThoroughfare ?? "",
                        "city": place?.locality ?? place?.subAdministrativeArea ?? "", "country": place?.country ?? ""]
        ]
        guard let url = URL(string: "https://duonestapp.pl/api/location/update"),
              let data = try? JSONSerialization.data(withJSONObject: body) else { finishRequest(.failed); return }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.httpBody = data
        upload = URLSession.shared.dataTask(with: request) { [weak self] _, response, _ in
            DispatchQueue.main.async {
                guard let self, self.pending?.credential == credential else { return }
                self.finishRequest((response as? HTTPURLResponse)?.statusCode == 200 ? .newData : .failed)
            }
        }
        upload?.resume()
    }

    private func finishRequest(_ result: UIBackgroundFetchResult) {
        guard let pending else { return }
        self.pending = nil
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        geocoder.cancelGeocode()
        upload?.cancel()
        upload = nil
        pending.complete(result)
    }
}
