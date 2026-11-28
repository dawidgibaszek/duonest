import Capacitor
import Foundation
import UIKit
import WidgetKit

/// Bridge for plugins/native-widget.client.ts: the app publishes saved partner drawings to the widget.
@objc(DuoWidgetPlugin)
final class DuoWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "DuoWidgetPlugin"
    let jsName = "DuoWidget"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refreshLocation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDoodle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasReadAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPushToken", returnType: CAPPluginReturnPromise)
    ]

    private let store = DoodleWidgetStore.shared
    private var hasReloadedDoodle = false

    @objc func setSession(_ call: CAPPluginCall) {
        let session = DoodleWidgetSession(json: call.options as? [String: Any] ?? [:])
        if session == nil && call.getString("uid") != nil {
            call.reject("Incomplete widget session")
            return
        }
        let previous = store.session()
        store.setSession(session)
        if session != nil {
            let partnerName = call.getString("partnerName") ?? ""
            store.update { $0.partnerName = partnerName }
        }
        let sessionChanged = store.session() != previous
        if !hasReloadedDoodle || sessionChanged {
            hasReloadedDoodle = true
            DoodleWidgetReloader.reload()
        }
        if sessionChanged {
            WidgetCenter.shared.reloadTimelines(ofKind: LocationWidgetConfig.kind)
            if session != nil {
                Task {
                    _ = await LocationWidgetSync.refresh()
                    WidgetCenter.shared.reloadTimelines(ofKind: LocationWidgetConfig.kind)
                }
            }
        }
        call.resolve()
    }

    @objc func refreshLocation(_ call: CAPPluginCall) {
        Task {
            _ = await LocationWidgetSync.refresh()
            WidgetCenter.shared.reloadTimelines(ofKind: LocationWidgetConfig.kind)
            call.resolve()
        }
    }

    @objc func setDoodle(_ call: CAPPluginCall) {
        guard let session = DoodleWidgetSession(json: call.options as? [String: Any] ?? [:]) else {
            call.resolve()
            return
        }
        let doodle = DoodleWidgetDoodle(json: call.options["doodle"] as? [String: Any])
        if store.setDoodle(doodle, session: session) { DoodleWidgetReloader.reload() }
        call.resolve()
    }

    @objc func hasReadAccess(_ call: CAPPluginCall) {
        let session = store.session()
        call.resolve(["valid": session?.credential != nil &&
                      session?.uid == call.getString("uid") &&
                      session?.partnershipId == call.getString("partnershipId")])
    }

    @objc func getPushToken(_ call: CAPPluginCall) {
        guard let push = store.pushToken() else {
            call.resolve([:])
            return
        }
        call.resolve(["token": push.token, "environment": push.environment])
    }
}

/// Coalesces bursts of updates into at most one timeline reload per second.
enum DoodleWidgetReloader {
    private static let queue = DispatchQueue(label: "com.belka.duonest.widget-reload")
    private static let interval: TimeInterval = 1
    private static var pending = false
    private static var lastReload = Date.distantPast

    static func reload() {
        queue.async {
            guard !pending else { return }
            pending = true
            let delay = max(0, lastReload.addingTimeInterval(interval).timeIntervalSinceNow)
            queue.asyncAfter(deadline: .now() + delay) {
                pending = false
                lastReload = Date()
                WidgetCenter.shared.reloadTimelines(ofKind: DoodleWidgetConfig.kind)
            }
        }
    }
}

/// Silent push sent to the recipient's devices when a drawing is saved or cleared.
enum DoodleWidgetPush {
    /// Returns false for messages that are not meant for the widget.
    static func handle(_ userInfo: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
        guard userInfo["widget"] as? String == "doodle" else { return false }
        guard let session = DoodleWidgetStore.shared.session(),
              userInfo["recipientProfileId"] as? String == session.profileId else {
            completion(.noData)
            return true
        }
        switch userInfo["action"] as? String {
        case "DOODLE_SAVE", "DOODLE_CLEAR":
            Task {
                let refreshed = await DoodleWidgetSync.refresh()
                WidgetCenter.shared.reloadTimelines(ofKind: DoodleWidgetConfig.kind)
                completion(refreshed != nil ? .newData : .failed)
            }
        default:
            completion(.noData)
        }
        return true
    }
}
