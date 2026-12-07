import CoreLocation
import Darwin
import Foundation
import OSLog

final class LocationPushService: NSObject, CLLocationPushServiceExtension, CLLocationManagerDelegate {
    private let logger = Logger(subsystem: "com.belka.duonest", category: "location-push")
    private var completion: (@Sendable () -> Void)?
    private var attempt: UUID?
    private var endServiceSession: (() -> Void)?
    private var manager: CLLocationManager?
    private var claim: URLSessionDataTask?
    private var requestLock: LocationRequestLock?
    private var upload: URLSessionDataTask?
    private var geocoder: CLGeocoder?
    private var grant: LocationSharingGrant?
    private var credential: String?
    private var expiry = Date.distantPast
    private var measurementStartedAt: Date?
    private var lowPower = false
    private var grantChanges: DispatchSourceFileSystemObject?
    private var terminating = false
    private var checkingFailure = false
    private var isCurrent: Bool { expiry > Date() && grant?.isCurrent == true }

    func didReceiveLocationPushPayload(_ payload: [String: Any], completion: @escaping @Sendable () -> Void) {
        DispatchQueue.main.async {
            guard !self.terminating, self.completion == nil, let push = LocationPushRequest(payload),
                  let grant = LocationSharingGrant.read(), grant.isCurrent,
                  let file = LocationSharingGrant.file, let lock = LocationRequestLock() else { completion(); return }
            let descriptor = open(file.path, O_EVTONLY)
            guard descriptor >= 0 else { completion(); return }
            let attempt = UUID()
            self.requestLock = lock
            self.attempt = attempt
            self.completion = completion
            self.grant = grant
            self.expiry = min(push.expiry, grant.expiry, Date().addingTimeInterval(24))
            let changes = DispatchSource.makeFileSystemObjectSource(fileDescriptor: descriptor,
                eventMask: [.delete, .rename, .write, .revoke], queue: .main)
            changes.setCancelHandler { close(descriptor) }
            changes.setEventHandler { [weak self] in
                guard let self, self.attempt == attempt else { return }
                if !self.isCurrent { self.finish() }
            }
            self.grantChanges = changes
            changes.resume()
            self.claim = LocationUpload.claim(push, grant: grant) { [weak self] claim in
                guard let self, self.attempt == attempt else { return }
                self.claim = nil
                guard self.isCurrent, let claim,
                      let expiry = LocationPushRequest.futureDate(claim.expiresAt) else { self.finish(); return }
                self.credential = claim.credential
                self.expiry = min(self.expiry, expiry)
                self.lowPower = claim.lowPower == true
                self.scheduleFinish(attempt)
                self.requestFix(attempt)
            }
            guard let claim = self.claim else { self.finish(); return }
            self.scheduleFinish(attempt)
            claim.resume()
        }
    }

    private func scheduleFinish(_ attempt: UUID) {
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, expiry.timeIntervalSinceNow)) { [weak self] in
            guard let self, self.attempt == attempt else { return }
            self.finish()
        }
    }

    private func requestFix(_ attempt: UUID) {
        let manager = CLLocationManager()
        self.manager = manager
        LocationUpload.checkServices { [weak self] enabled in
            guard let self, self.attempt == attempt, !self.checkingFailure else { return }
            guard self.isCurrent else { self.finish(); return }
            guard enabled, manager.authorizationStatus == .authorizedAlways else {
                self.sendFailure(enabled ? .permissionDenied : .servicesDisabled)
                return
            }
            if self.lowPower, let cached = manager.location, LocationUpload.isUsableFix(cached, since: nil) {
                self.completeFix(cached, manager: manager, attempt: attempt)
                return
            }
            if #available(iOS 18.0, *) {
                let session = CLServiceSession(authorization: .always)
                self.endServiceSession = { session.invalidate() }
            }
            manager.delegate = self
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            self.logger.info("Location Push fix started")
            self.measurementStartedAt = Date()
            manager.startUpdatingLocation()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + LocationUpload.samplingBudget(until: expiry, lowPower: lowPower)) { [weak self] in
            guard let self, self.attempt == attempt, self.geocoder == nil else { return }
            self.reportFailure(attempt)
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard self.manager === manager, geocoder == nil, upload == nil, !checkingFailure, let attempt else { return }
        guard isCurrent else { finish(); return }
        guard manager.authorizationStatus == .authorizedAlways else {
            reportFailure(attempt)
            return
        }
        guard let since = measurementStartedAt,
              let fix = locations.last(where: { LocationUpload.isUsableFix($0, since: lowPower ? nil : since) }) else { return }
        completeFix(fix, manager: manager, attempt: attempt)
    }

    private func completeFix(_ fix: CLLocation, manager: CLLocationManager, attempt: UUID) {
        manager.stopUpdatingLocation()
        let geocoder = CLGeocoder()
        self.geocoder = geocoder
        geocoder.reverseGeocodeLocation(fix, preferredLocale: Locale(identifier: "pl_PL")) { places, _ in
            DispatchQueue.main.async { self.send(fix, place: places?.first, attempt: attempt) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.send(fix, place: nil, attempt: attempt) }
    }

    @MainActor
    private func send(_ fix: CLLocation, place: CLPlacemark?, attempt: UUID) {
        guard self.attempt == attempt, upload == nil, !checkingFailure else { return }
        guard let credential, isCurrent else { finish(); return }
        guard manager?.authorizationStatus == .authorizedAlways else { reportFailure(attempt); return }
        send(LocationUpload.request(fix, place: place, credential: credential), attempt: attempt)
    }

    private func reportFailure(_ attempt: UUID) {
        guard upload == nil, !checkingFailure else { return }
        guard isCurrent else { finish(); return }
        checkingFailure = true
        manager?.delegate = nil
        manager?.stopUpdatingLocation()
        geocoder?.cancelGeocode()
        LocationUpload.checkServices { [weak self] enabled in
            guard let self, self.attempt == attempt else { return }
            let failure: LocationUpload.Failure = !enabled ? .servicesDisabled :
                (self.manager?.authorizationStatus == .authorizedAlways ? .unavailable : .permissionDenied)
            self.sendFailure(failure)
        }
    }

    private func sendFailure(_ failure: LocationUpload.Failure) {
        guard let attempt, let credential, isCurrent else { finish(); return }
        send(LocationUpload.request(failure: failure, credential: credential), attempt: attempt)
    }

    private func send(_ update: URLRequest?, attempt: UUID) {
        guard upload == nil else { return }
        guard let request = update else { finish(); return }
        logger.info("Location Push upload started")
        upload = URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                guard self.attempt == attempt else { return }
                _ = LocationUpload.logResult(data: data, response: response, error: error, kind: "location-push", logger: self.logger)
                self.finish()
            }
        }
        upload?.resume()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard self.manager === manager, geocoder == nil, upload == nil, let attempt else { return }
        if (error as? CLError)?.code == .locationUnknown { return }
        let code = (error as NSError).code
        logger.warning("Location Push Core Location failed (code \(code, privacy: .public))")
        reportFailure(attempt)
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard self.manager === manager, manager.authorizationStatus != .authorizedAlways, let attempt else { return }
        reportFailure(attempt)
    }

    func serviceExtensionWillTerminate() {
        if Thread.isMainThread { terminate() }
        else { DispatchQueue.main.sync { self.terminate() } }
    }

    private func terminate() {
        terminating = true
        finish()
    }

    private func finish() {
        attempt = nil
        grantChanges?.cancel()
        grantChanges = nil
        endServiceSession?()
        endServiceSession = nil
        manager?.delegate = nil
        manager?.stopUpdatingLocation()
        manager = nil
        geocoder?.cancelGeocode()
        geocoder = nil
        claim?.cancel()
        claim = nil
        upload?.cancel()
        upload = nil
        requestLock = nil
        credential = nil
        measurementStartedAt = nil
        lowPower = false
        checkingFailure = false
        grant = nil
        let done = completion
        completion = nil
        done?()
    }
}
