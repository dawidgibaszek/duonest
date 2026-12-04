import CoreLocation
import Foundation
import OSLog

final class LocationPushService: NSObject, CLLocationPushServiceExtension, CLLocationManagerDelegate {
    private let logger = Logger(subsystem: "com.belka.duonest", category: "location-push")
    private let defaults = UserDefaults(suiteName: "group.com.belka.duonest")
    private var completion: (() -> Void)?
    private var endServiceSession: (() -> Void)?
    private var manager: CLLocationManager?
    private var upload: URLSessionDataTask?
    private var geocoder: CLGeocoder?
    private var grant: String?
    private var credential: String?
    private var expiry = Date.distantPast
    private var authorized: Bool {
        guard let grant else { return false }
        return manager?.authorizationStatus == .authorizedAlways && expiry > Date() &&
            grant == defaults?.string(forKey: "duonest.location.on-demand-grant")
    }

    func didReceiveLocationPushPayload(_ payload: [String: Any], completion: @escaping @Sendable () -> Void) {
        DispatchQueue.main.async {
            self.finish()
            guard let grant = payload["grantId"] as? String,
                  let credential = payload["credential"] as? String,
                  let raw = payload["expiresAt"] as? String, let ms = Double(raw), ms.isFinite else { completion(); return }
            self.completion = completion
            self.grant = grant
            self.credential = credential
            self.expiry = Date(timeIntervalSince1970: ms / 1000)
            let manager = CLLocationManager()
            self.manager = manager
            guard self.authorized else {
                self.logger.info("Location Push fix skipped because permission or request is no longer valid")
                self.finish()
                return
            }
            if #available(iOS 18.0, *) {
                let session = CLServiceSession(authorization: .always)
                self.endServiceSession = { session.invalidate() }
            }
            manager.delegate = self
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            self.logger.info("Location Push fix started")
            manager.requestLocation()
            DispatchQueue.main.asyncAfter(deadline: .now() + min(24, max(0, self.expiry.timeIntervalSinceNow))) {
                guard self.manager === manager else { return }
                self.logger.warning("Location Push fix timed out")
                self.finish()
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard self.manager === manager else { return }
        guard authorized, let credential,
              let fix = locations.last(where: { $0.horizontalAccuracy >= 0 && abs($0.timestamp.timeIntervalSinceNow) < 60 }) else {
            logger.info("No usable Location Push fix")
            finish()
            return
        }
        let geocoder = CLGeocoder()
        self.geocoder = geocoder
        geocoder.reverseGeocodeLocation(fix, preferredLocale: Locale(identifier: "pl_PL")) { places, _ in
            DispatchQueue.main.async { self.send(fix, place: places?.first, credential: credential, manager: manager) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.send(fix, place: nil, credential: credential, manager: manager) }
    }

    private func send(_ fix: CLLocation, place: CLPlacemark?, credential: String, manager: CLLocationManager) {
        guard self.manager === manager, upload == nil else { return }
        guard authorized, let request = LocationUpload.request(fix, place: place, credential: credential) else { finish(); return }
        logger.info("Location Push upload started")
        upload = URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                guard self.manager === manager else { return }
                _ = LocationUpload.logResult(data: data, response: response, error: error, kind: "location-push", logger: self.logger)
                self.finish()
            }
        }
        upload?.resume()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard self.manager === manager else { return }
        let code = (error as NSError).code
        logger.warning("Location Push Core Location failed (code \(code, privacy: .public))")
        finish()
    }

    func serviceExtensionWillTerminate() { finish() }

    private func finish() {
        endServiceSession?()
        endServiceSession = nil
        manager?.delegate = nil
        manager?.stopUpdatingLocation()
        manager = nil
        geocoder?.cancelGeocode()
        geocoder = nil
        upload?.cancel()
        upload = nil
        credential = nil
        grant = nil
        let done = completion
        completion = nil
        done?()
    }
}
