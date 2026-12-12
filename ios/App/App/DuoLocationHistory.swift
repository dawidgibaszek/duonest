import CoreLocation
import CoreMotion
import UIKit

// The app owns this recorder. Location Push and WidgetKit never load its queue.
@MainActor
final class DuoLocationHistory: NSObject, @preconcurrency CLLocationManagerDelegate {
    static let shared = DuoLocationHistory()
    private static let enabledKey = "duonest.location-history-v3.enabled"
    private static let boundaryId = "duonest.history.stationary-region"

    private struct Activation {
        let grant: DuoHistoryGrant
        let complete: (String?) -> Void
        var askedForAlways = false
    }

    private lazy var monitor: CLLocationManager = makeManager()
    private lazy var sampler: CLLocationManager = makeManager()
    private let motion = CMMotionActivityManager()
    private let sync = DuoHistorySync()
    private var grant: DuoHistoryGrant?
    private var activation: Activation?
    private var activationTimeout: DispatchWorkItem?
    private var detector = DuoHistoryTripDetector()
    private var monitoring = false
    private var motionMonitoring = false
    private var recentMotion: (activity: CMMotionActivity, receivedAt: Date)?
    private var sampling = false
    private var recentSpeed: Double?
    private var lastCapturedAt: Int64 = 0
    private var samplingTimeout: DispatchWorkItem?
    private var expiration: DispatchWorkItem?
    private var endServiceSession: (() -> Void)?
    private var batteryMonitoringWasEnabled: Bool?
    private var boundary: CLCircularRegion?
    private var restoring = false
    private var beganAt: Int64 = 0
    private var unpublished: DuoHistoryTrip?
    private var storageUnavailable = false

    private override init() {
        super.init()
        sync.unauthorized = { [weak self] rejected in
            guard let self, self.grant == rejected else { return }
            try? self.clearRecording(revoke: false)
        }
        sync.freedQueueSlot = { [weak self] in self?.resumeAfterStorageFailure() }
        NotificationCenter.default.addObserver(self, selector: #selector(energyChanged(_:)),
                                               name: Notification.Name.NSProcessInfoPowerStateDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(energyChanged(_:)),
                                               name: UIDevice.batteryLevelDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(protectedDataAvailable(_:)),
                                               name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil)
    }

    private func makeManager() -> CLLocationManager {
        let manager = CLLocationManager()
        manager.delegate = self
        return manager
    }

    func restore() {
        guard !restoring, grant == nil, UserDefaults.standard.bool(forKey: Self.enabledKey) else { return }
        restoring = true
        defer { restoring = false }
        let previous: DuoHistoryGrant?
        do { previous = try DuoHistoryStore.restore() }
        catch { return }
        guard let previous else {
            try? clearRecording(revoke: false)
            return
        }
        grant = previous
        guard previous.isValid, permissionAvailable else {
            try? clearRecording(revoke: true)
            return
        }
        do {
            detector = try DuoHistoryStore.loadDetector(previous)
        } catch is DecodingError {
            detector = DuoHistoryTripDetector()
        } catch {
            // Retry unreadable protected files on unlock without replacing the checkpoint.
            grant = nil
            return
        }
        beganAt = previous.beganAt
        lastCapturedAt = detector.latestFixAt ?? 0
        let completed = detector.recover(at: now)
        if completed != nil { persist(completed) }
        guard grant == previous else { return }
        beginMonitoring(previous)
        sync.restore(previous)
        if detector.trip != nil || detector.awaitingMovementConfirmation { startSampling() }
    }

    func becameActive() {
        restore()
        if activation != nil { resolvePermission() }
        guard currentGrant() != nil else { return }
        sync.sendNext()
        if storageUnavailable { resumeAfterStorageFailure() }
        guard !storageUnavailable else { return }
        if let completed = detector.recover(at: now) {
            persist(completed)
            if sampling {
                tuneSampler()
                scheduleSamplingTimeout()
            }
        }
        guard !storageUnavailable else { return }
        startMotion(allowPrompt: UIApplication.shared.applicationState == .active)
        if !sampling && detector.needsForegroundProbe(at: now, hasBoundary: boundary != nil) { startSampling() }
    }

    func start(_ grant: DuoHistoryGrant, complete: @escaping (String?) -> Void) {
        guard UIApplication.shared.applicationState == .active else {
            complete("Otwórz DuoNest, aby włączyć historię lokalizacji.")
            return
        }
        guard activation == nil else {
            complete("Trwa prośba o dostęp do lokalizacji.")
            return
        }
        activation = Activation(grant: grant, complete: complete)
        let timeout = DispatchWorkItem { [weak self] in
            guard let self, self.activation?.grant.id == grant.id else { return }
            self.finishActivation("W ustawieniach DuoNest włącz lokalizację „Zawsze” i dokładne położenie.")
        }
        activationTimeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 40, execute: timeout)
        if monitor.authorizationStatus == .notDetermined {
            monitor.requestWhenInUseAuthorization()
        } else {
            resolvePermission()
        }
    }

    private func resolvePermission() {
        guard let activation else { return }
        if permissionAvailable {
            guard activation.grant.isValid else {
                finishActivation("Sesja rejestrowania wygasła.")
                return
            }
            do {
                if grant?.token != activation.grant.token || grant?.uid != activation.grant.uid {
                    try clearRecording(revoke: true)
                    try DuoHistoryStore.save(activation.grant)
                    grant = activation.grant
                    beganAt = activation.grant.beganAt
                    UserDefaults.standard.set(true, forKey: Self.enabledKey)
                    beginMonitoring(activation.grant)
                    sync.restore(activation.grant)
                    startSampling()
                }
                finishActivation(nil)
            } catch {
                finishActivation("Nie udało się zapisać ustawień historii lokalizacji.")
            }
            return
        }
        switch monitor.authorizationStatus {
        case .notDetermined:
            return
        case .authorizedWhenInUse:
            if !activation.askedForAlways {
                self.activation?.askedForAlways = true
                monitor.requestAlwaysAuthorization()
            }
        default:
            finishActivation("W ustawieniach DuoNest włącz lokalizację „Zawsze” i dokładne położenie.")
        }
    }

    private func finishActivation(_ message: String?) {
        activationTimeout?.cancel()
        activationTimeout = nil
        let callback = activation?.complete
        activation = nil
        callback?(message)
    }

    func stop(expectedExpiresAt: Double?) throws {
        if expectedExpiresAt == nil || activation?.grant.expiresAt == expectedExpiresAt {
            finishActivation("Rejestrowanie zostało zatrzymane.")
        }
        if let expectedExpiresAt {
            let installed = try grant ?? DuoHistoryStore.restore()
            guard installed?.expiresAt == expectedExpiresAt else { return }
        }
        try clearRecording(revoke: true)
    }

    private func clearRecording(revoke: Bool) throws {
        let previous = grant ?? (try? DuoHistoryStore.restore())
        grant = nil
        UserDefaults.standard.removeObject(forKey: Self.enabledKey)
        stopSampling()
        if monitoring {
            monitor.stopMonitoringSignificantLocationChanges()
            monitor.stopMonitoringVisits()
            monitoring = false
        }
        removeBoundary()
        motion.stopActivityUpdates()
        motionMonitoring = false
        recentMotion = nil
        expiration?.cancel()
        expiration = nil
        endServiceSession?()
        endServiceSession = nil
        if let original = batteryMonitoringWasEnabled {
            UIDevice.current.isBatteryMonitoringEnabled = original
            batteryMonitoringWasEnabled = nil
        }
        detector = DuoHistoryTripDetector()
        beganAt = 0
        lastCapturedAt = 0
        unpublished = nil
        storageUnavailable = false
        sync.stop(previous, revoke: revoke)
        try DuoHistoryStore.remove()
    }

    var status: [String: Any] {
        restore()
        guard let grant = currentGrant() else { return ["active": false, "state": "disabled"] }
        let state: String
        if storageUnavailable { state = "storageUnavailable" }
        else if powerLimited { state = "lowPower" }
        else if detector.trip != nil { state = "recording" }
        else { state = sampling ? "possibleMovement" : "stationary" }
        return ["active": true, "uid": grant.uid, "expiresAt": grant.expiresAt, "state": state]
    }

    func handleBackgroundEvents(completion: @escaping () -> Void) {
        sync.handleEvents(completion: completion)
    }

    private var now: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    private var permissionAvailable: Bool {
        monitor.authorizationStatus == .authorizedAlways && monitor.accuracyAuthorization == .fullAccuracy
    }
    private var powerLimited: Bool {
        let battery = UIDevice.current.batteryLevel
        return ProcessInfo.processInfo.isLowPowerModeEnabled || (battery >= 0 && battery < 0.15)
    }

    private func currentGrant() -> DuoHistoryGrant? {
        guard let grant else { return nil }
        guard grant.isValid, permissionAvailable else {
            try? clearRecording(revoke: true)
            return nil
        }
        return grant
    }

    private func beginMonitoring(_ grant: DuoHistoryGrant) {
        guard !monitoring else { return }
        monitoring = true
        if #available(iOS 18.0, *) {
            let session = CLServiceSession(authorization: .always)
            endServiceSession = { session.invalidate() }
        }
        if CLLocationManager.significantLocationChangeMonitoringAvailable() { monitor.startMonitoringSignificantLocationChanges() }
        monitor.startMonitoringVisits()
        boundary = monitor.monitoredRegions.first(where: { $0.identifier == Self.boundaryId }) as? CLCircularRegion
        startMotion(allowPrompt: UIApplication.shared.applicationState == .active)
        batteryMonitoringWasEnabled = UIDevice.current.isBatteryMonitoringEnabled
        UIDevice.current.isBatteryMonitoringEnabled = true
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.grant == grant else { return }
            _ = self.currentGrant()
        }
        expiration = work
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0, grant.expiresAt / 1000 - Date().timeIntervalSince1970), execute: work)
    }

    private func startMotion(allowPrompt: Bool) {
        guard !motionMonitoring, CMMotionActivityManager.isActivityAvailable() else { return }
        let authorization = CMMotionActivityManager.authorizationStatus()
        guard authorization == .authorized || (authorization == .notDetermined && allowPrompt) else { return }
        motionMonitoring = true
        motion.startActivityUpdates(to: .main) { [weak self] activity in
            guard let self, let activity, self.currentGrant() != nil else { return }
            self.recentMotion = (activity, Date())
            if activity.confidence != .low && (activity.walking || activity.running || activity.cycling || activity.automotive)
                && !activity.stationary {
                self.startSampling()
            }
            self.tuneSampler()
        }
    }

    private func startSampling() {
        guard !sampling, !storageUnavailable, currentGrant() != nil else { return }
        sampling = true
        sampler.allowsBackgroundLocationUpdates = true
        sampler.showsBackgroundLocationIndicator = true
        tuneSampler()
        sampler.startUpdatingLocation()
        scheduleSamplingTimeout()
    }

    private func scheduleSamplingTimeout() {
        samplingTimeout?.cancel()
        let delay = detector.interruptionDeadline.map { max(0, Double($0 - now) / 1000) } ?? 90
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.sampling, self.currentGrant() != nil else { return }
            if let end = self.detector.trip?.points.last, let deadline = self.detector.interruptionDeadline {
                let timestamp = self.now
                guard timestamp >= deadline else {
                    self.scheduleSamplingTimeout()
                    return
                }
                let completed = self.detector.recover(at: timestamp)
                self.persist(completed)
                if !self.storageUnavailable { self.updateBoundary(with: end) }
            }
            self.stopSampling()
        }
        samplingTimeout = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func stopSampling() {
        samplingTimeout?.cancel()
        samplingTimeout = nil
        if sampling {
            sampler.stopUpdatingLocation()
            sampler.allowsBackgroundLocationUpdates = false
            sampling = false
        }
        recentSpeed = nil
    }

    @objc private nonisolated func energyChanged(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in self?.tuneSampler() }
    }

    @objc private nonisolated func protectedDataAvailable(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in self?.becameActive() }
    }

    private func tuneSampler() {
        guard sampling, grant != nil else { return }
        let activity = recentMotion.flatMap {
            Date().timeIntervalSince($0.receivedAt) < 15 * 60 && $0.activity.confidence != .low ? $0.activity : nil
        }
        let stationary = activity?.stationary == true || recentSpeed.map { $0 <= 0.6 } == true
        let vehicle = !stationary && (activity?.automotive == true || (recentSpeed ?? 0) >= 10)
        let limited = powerLimited
        let probing = detector.trip == nil && !detector.awaitingMovementConfirmation
        // A distance filter during a stop could suppress the fixes needed to close the trip.
        let distance: CLLocationDistance
        if stationary || detector.trip == nil { distance = kCLDistanceFilterNone }
        else if limited { distance = vehicle ? 60 : 35 }
        else { distance = vehicle ? 30 : 14 }
        let accuracy = limited || stationary || probing ? kCLLocationAccuracyNearestTenMeters : kCLLocationAccuracyBest
        let type: CLActivityType = vehicle ? .automotiveNavigation : .other
        if sampler.pausesLocationUpdatesAutomatically != probing { sampler.pausesLocationUpdatesAutomatically = probing }
        if sampler.distanceFilter != distance { sampler.distanceFilter = distance }
        if sampler.desiredAccuracy != accuracy { sampler.desiredAccuracy = accuracy }
        if sampler.activityType != type { sampler.activityType = type }
    }

    private func classify(_ location: CLLocation, speed: Double?) -> (String, Double) {
        guard let recentMotion, Date().timeIntervalSince(recentMotion.receivedAt) < 15 * 60,
              recentMotion.activity.startDate.timeIntervalSince(location.timestamp) <= 5,
              recentMotion.activity.confidence != .low else { return ("unknown", 0) }
        let activity = recentMotion.activity
        let confidence: Double = activity.confidence == .high ? 0.9 : 0.65
        if activity.stationary, speed.map({ $0 < 1 }) != false { return ("stationary", confidence) }
        if activity.automotive { return ("vehicle", confidence) }
        if activity.cycling, speed.map({ $0 < 22 }) != false { return ("cycling", confidence) }
        if activity.running, speed.map({ $0 < 9 }) != false { return ("running", confidence) }
        if activity.walking, speed.map({ $0 < 4 }) != false { return ("walking", confidence) }
        return ("unknown", 0)
    }

    private func persist(_ completed: DuoHistoryTrip?) {
        guard let grant else { return }
        do {
            try DuoHistoryStore.saveDetector(detector, completed: completed, grant: grant)
            storageUnavailable = false
            unpublished = nil
            if completed != nil { sync.sendNext() }
        } catch {
            storageUnavailable = true
            unpublished = completed
            stopSampling()
        }
    }

    private func resumeAfterStorageFailure() {
        guard storageUnavailable, currentGrant() != nil else { return }
        persist(unpublished)
        if !storageUnavailable { startSampling() }
    }

    private func updateBoundary(with point: DuoHistoryPoint) {
        guard CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self), point.accuracy <= 40 else { return }
        let center = CLLocationCoordinate2D(latitude: point.latitude, longitude: point.longitude)
        let radius = min(monitor.maximumRegionMonitoringDistance, max(120, point.accuracy * 3))
        guard radius >= 100 else { return }
        if let boundary, boundary.contains(center) { return }
        removeBoundary()
        let region = CLCircularRegion(center: center, radius: radius, identifier: Self.boundaryId)
        region.notifyOnEntry = false
        region.notifyOnExit = true
        boundary = region
        monitor.startMonitoring(for: region)
    }

    private func removeBoundary() {
        for region in monitor.monitoredRegions where region.identifier == Self.boundaryId { monitor.stopMonitoring(for: region) }
        if let boundary { monitor.stopMonitoring(for: boundary) }
        boundary = nil
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard manager === monitor, !restoring else { return }
        if activation != nil { resolvePermission() }
        if grant != nil { _ = currentGrant() }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let grant = currentGrant() else { return }
        if manager === monitor {
            startSampling()
            sync.sendNext()
        }
        guard (manager === sampler || manager === monitor), sampling else { return }
        var checkpointNeeded = false
        var observedStop = false
        let limited = powerLimited
        for fix in locations.sorted(by: { $0.timestamp < $1.timestamp }) {
            let actualTime = fix.timestamp.timeIntervalSince1970 * 1000
            guard actualTime.isFinite, actualTime >= Double(beganAt), actualTime <= min(Double(now + 30_000), grant.expiresAt),
                  CLLocationCoordinate2DIsValid(fix.coordinate), fix.horizontalAccuracy >= 0,
                  fix.horizontalAccuracy <= 70 else { continue }
            let capturedAt = Int64(actualTime)
            let speed = fix.speed >= 0 && fix.speed <= 95 && fix.speedAccuracy >= 0 && fix.speedAccuracy <= 3 ? fix.speed : nil
            let (activity, confidence) = classify(fix, speed: speed)
            let interval = DuoHistoryTripDetector.sampleInterval(activity: activity, speed: speed, powerLimited: limited)
            guard capturedAt - lastCapturedAt >= interval else { continue }
            let latitude = (fix.coordinate.latitude * 1_000_000).rounded() / 1_000_000
            let longitude = (fix.coordinate.longitude * 1_000_000).rounded() / 1_000_000
            let accuracy = (fix.horizontalAccuracy * 10).rounded(.up) / 10
            let point = DuoHistoryPoint(capturedAt: capturedAt, latitude: latitude,
                                        longitude: longitude, accuracy: accuracy,
                                        activity: activity, confidence: confidence)
            let wasTraveling = detector.trip != nil
            let hadCandidate = detector.awaitingMovementConfirmation
            let previousFixAt = detector.latestFixAt
            let supportedSpeed = speed.map { max(0, $0 - fix.speedAccuracy) }
            let completed = detector.record(point, speed: supportedSpeed)
            // A rejected outlier must not delay the next valid measurement or cause a disk write.
            guard previousFixAt != detector.latestFixAt || completed != nil else { continue }
            lastCapturedAt = capturedAt
            recentSpeed = speed
            let traveling = detector.trip != nil
            observedStop = wasTraveling && !traveling && activity == "stationary"
            if traveling && boundary != nil { removeBoundary() }
            if !traveling, let anchor = detector.anchor { updateBoundary(with: anchor) }
            checkpointNeeded = completed == nil
            if let completed {
                persist(completed)
                guard !storageUnavailable else { return }
            }
            if wasTraveling != traveling || (!hadCandidate && detector.awaitingMovementConfirmation) {
                scheduleSamplingTimeout()
            }
            guard self.grant == grant else { return }
        }
        // Core Location may deliver a batch after a background wake. Flush the latest state once.
        if checkpointNeeded { persist(nil) }
        if observedStop, boundary != nil {
            stopSampling()
            return
        }
        tuneSampler()
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        guard manager === monitor, region.identifier == Self.boundaryId, currentGrant() != nil else { return }
        removeBoundary()
        startSampling()
    }

    func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        guard manager === monitor, currentGrant() != nil else { return }
        sync.sendNext()
        guard !storageUnavailable else { return }
        if visit.departureDate != .distantFuture { startSampling() }
        else if let end = detector.trip?.points.last,
                visit.horizontalAccuracy >= 0, visit.horizontalAccuracy <= 70,
                end.capturedAt <= Int64(visit.arrivalDate.timeIntervalSince1970 * 1000) + 60_000 {
            let endLocation = CLLocation(latitude: end.latitude, longitude: end.longitude)
            let visitLocation = CLLocation(latitude: visit.coordinate.latitude, longitude: visit.coordinate.longitude)
            if endLocation.distance(from: visitLocation) < max(100, end.accuracy + visit.horizontalAccuracy),
               let completed = detector.finishAfterObservedStop(at: now) {
                persist(completed)
                updateBoundary(with: end)
                stopSampling()
            }
        }
    }

    func locationManagerDidPauseLocationUpdates(_ manager: CLLocationManager) {
        guard manager === sampler, sampling, currentGrant() != nil else { return }
        if let latest = detector.trip?.points.last {
            if let completed = detector.finishAfterObservedStop(at: latest.capturedAt) {
                persist(completed)
            } else {
                stopSampling()
                startSampling()
                return
            }
        }
        stopSampling()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if (error as? CLError)?.code == .denied { _ = currentGrant() }
    }
}
