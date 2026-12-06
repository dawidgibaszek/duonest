import CoreLocation
import UIKit

@MainActor
final class DuoForegroundLocation: NSObject, @preconcurrency CLLocationManagerDelegate {
    static let shared = DuoForegroundLocation()

    enum Failure: Error {
        case foregroundRequired, alreadyPending, permission, noCurrentFix

        var message: String {
            switch self {
            case .foregroundRequired: return "Otwórz DuoNest, aby wykonać pomiar."
            case .alreadyPending: return "Trwa wykonywanie pomiaru lokalizacji."
            case .permission: return "Zezwól DuoNest na lokalizację w ustawieniach telefonu."
            case .noCurrentFix: return "Nie udało się uzyskać świeżego pomiaru lokalizacji."
            }
        }
    }

    private struct Capture {
        let id = UUID()
        let complete: (Result<CLLocation, Failure>) -> Void
        var startedAt: Date? = nil
        var attempts = 0
    }

    private lazy var manager: CLLocationManager = {
        let manager = CLLocationManager()
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.delegate = self
        return manager
    }()
    private var pendingCapture: Capture?
    private var requesting = false
    private var timeout: DispatchWorkItem?

    private override init() {
        super.init()
        let notifications = NotificationCenter.default
        notifications.addObserver(self, selector: #selector(becameActive(_:)), name: UIApplication.didBecomeActiveNotification, object: nil)
        notifications.addObserver(self, selector: #selector(becameActive(_:)), name: UIScene.didActivateNotification, object: nil)
        notifications.addObserver(self, selector: #selector(enteredBackground(_:)), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    func capture(_ complete: @escaping (Result<CLLocation, Failure>) -> Void) {
        guard UIApplication.shared.applicationState == .active else {
            complete(.failure(.foregroundRequired))
            return
        }
        guard pendingCapture == nil else {
            complete(.failure(.alreadyPending))
            return
        }
        let pending = Capture(complete: complete)
        pendingCapture = pending
        let timer = DispatchWorkItem { [weak self] in
            guard let self, self.pendingCapture?.id == pending.id else { return }
            self.finish(.failure(.noCurrentFix))
        }
        timeout = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + 35, execute: timer)
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        else { beginIfAuthorized() }
    }

    private func beginIfAuthorized() {
        guard let pending = pendingCapture, !requesting, UIApplication.shared.applicationState == .active else { return }
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            guard pending.attempts < 3 else { finish(.failure(.noCurrentFix)); return }
            if pending.startedAt == nil { pendingCapture?.startedAt = Date() }
            pendingCapture?.attempts += 1
            requesting = true
            manager.requestLocation()
        case .notDetermined:
            break
        default:
            finish(.failure(.permission))
        }
    }

    private func retry() {
        requesting = false
        guard let id = pendingCapture?.id else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, self.pendingCapture?.id == id else { return }
            self.beginIfAuthorized()
        }
    }

    private func finish(_ result: Result<CLLocation, Failure>) {
        guard let pending = pendingCapture else { return }
        pendingCapture = nil
        requesting = false
        timeout?.cancel()
        timeout = nil
        manager.stopUpdatingLocation()
        pending.complete(result)
    }

    @objc private nonisolated func becameActive(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in self?.beginIfAuthorized() }
    }

    @objc private nonisolated func enteredBackground(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in self?.finish(.failure(.foregroundRequired)) }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            finish(.failure(.permission))
        } else {
            beginIfAuthorized()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let beganAt = pendingCapture?.startedAt, requesting else { return }
        guard UIApplication.shared.applicationState == .active else {
            finish(.failure(.foregroundRequired))
            return
        }
        let latest = Date(timeIntervalSinceNow: 2)
        let recent = locations.filter {
            $0.timestamp >= beganAt && $0.timestamp <= latest && CLLocationCoordinate2DIsValid($0.coordinate)
                && $0.horizontalAccuracy.isFinite && (0...10_000).contains($0.horizontalAccuracy)
        }.max { $0.timestamp < $1.timestamp }
        if let recent { finish(.success(recent)) }
        else { retry() }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard pendingCapture != nil, requesting else { return }
        if (error as? CLError)?.code == .denied { finish(.failure(.permission)) }
        else { retry() }
    }
}
