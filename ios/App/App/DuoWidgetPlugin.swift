import Capacitor
import Foundation
import ImageIO
import UIKit
import WidgetKit

/// Publishes state from DuoNest to WidgetKit through the app group.
@objc(DuoWidgetPlugin)
final class DuoWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "DuoWidgetPlugin"
    let jsName = "DuoWidget"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "refreshLocation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDoodle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hasPetWidget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPetPortrait", returnType: CAPPluginReturnPromise),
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
        let changes = store.setSession(session, partnerName: call.getString("partnerName"))
        if !hasReloadedDoodle || changes.sessionChanged {
            hasReloadedDoodle = true
            DoodleWidgetConfig.kinds.forEach(WidgetReloader.reload)
        }
        if changes.accountChanged || changes.sessionChanged { WidgetReloader.reload(PetWidgetConfig.kind) }
        if changes.sessionChanged || changes.locationChanged {
            LocationWidgetConfig.kinds.forEach(WidgetReloader.reload)
        }
        if changes.sessionChanged { LocationWidgetPush.checkInstallation() }
        call.resolve()
    }

    @objc func refreshLocation(_ call: CAPPluginCall) {
        if store.session()?.credential != nil {
            LocationWidgetConfig.kinds.forEach(WidgetReloader.reload)
        }
        call.resolve()
    }

    @objc func setDoodle(_ call: CAPPluginCall) {
        guard let session = DoodleWidgetSession(json: call.options as? [String: Any] ?? [:]) else {
            call.resolve()
            return
        }
        let doodle = DoodleWidgetDoodle(json: call.options["doodle"] as? [String: Any])
        if store.setDoodle(doodle, session: session) {
            DoodleWidgetConfig.kinds.forEach(WidgetReloader.reload)
        }
        call.resolve()
    }

    @objc func setPet(_ call: CAPPluginCall) {
        guard let session = DoodleWidgetSession(json: call.options as? [String: Any] ?? [:]) else {
            call.resolve()
            return
        }
        let payload = call.getObject("pet")
        let pet = payload.flatMap { PetWidgetDetails(json: $0) }
        if (payload == nil || pet != nil) && store.setPet(pet, session: session) {
            WidgetReloader.reload(PetWidgetConfig.kind)
        }
        call.resolve()
    }

    @objc func hasPetWidget(_ call: CAPPluginCall) {
        WidgetCenter.shared.getCurrentConfigurations { [store = store] result in
            let installed = (try? result.get())?.contains { $0.kind == PetWidgetConfig.kind } ?? false
            let pet = store.petSnapshot()
            call.resolve([
                "installed": installed,
                "motionKey": pet?.awake?.key ?? "",
                "sleepMotionKey": pet?.asleep?.key ?? ""
            ])
        }
    }

    @objc func setPetPortrait(_ call: CAPPluginCall) {
        guard let session = DoodleWidgetSession(json: call.options as? [String: Any] ?? [:]),
              let key = call.getString("motionKey"), !key.isEmpty, key.utf8.count <= 4096,
              let animation = call.getInt("animation"), (0...260).contains(animation),
              call.getInt("offset") == 0, call.getInt("total") == 1,
              let frames = call.getArray("frames", String.self), frames.count == 1, frames[0].utf8.count <= 512_000,
              let image = Data(base64Encoded: frames[0]),
              image.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]),
              let source = CGImageSourceCreateWithData(image as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any],
              properties[kCGImagePropertyPixelWidth as String] as? Int == PetWidgetConfig.portraitSize,
              properties[kCGImagePropertyPixelHeight as String] as? Int == PetWidgetConfig.portraitSize else {
            call.resolve(["saved": false])
            return
        }
        let pose = PetWidgetPose(key: key, animation: animation, image: image, fromScreen: call.getBool("fromScreen"))
        let result = store.setPetPose(pose, session: session)
        if result.reload { WidgetReloader.reload(PetWidgetConfig.kind) }
        call.resolve(["saved": result.saved])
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

/// Coalesces bursts of updates into at most one timeline reload per second per kind.
enum WidgetReloader {
    private static let queue = DispatchQueue(label: "com.belka.duonest.widget-reload")
    private static let interval: TimeInterval = 1
    private static var pending = Set<String>()
    private static var lastReload: [String: Date] = [:]

    static func reload(_ kind: String) {
        queue.async {
            guard pending.insert(kind).inserted else { return }
            let delay = max(0, (lastReload[kind] ?? .distantPast).addingTimeInterval(interval).timeIntervalSinceNow)
            queue.asyncAfter(deadline: .now() + delay) {
                pending.remove(kind)
                lastReload[kind] = Date()
                WidgetCenter.shared.reloadTimelines(ofKind: kind)
            }
        }
    }
}

enum LocationWidgetPush {
    static func checkInstallation() {
        guard let session = DoodleWidgetStore.shared.session(), session.credential != nil else { return }
        checkInstallation(session, reloadIfInstalled: false) {}
    }

    private static func checkInstallation(_ session: DoodleWidgetSession, reloadIfInstalled: Bool,
                                          completion: @escaping () -> Void) {
        WidgetCenter.shared.getCurrentConfigurations { configurations in
            guard case .success(let installed) = configurations, DoodleWidgetStore.shared.session() == session else {
                completion()
                return
            }
            let installedKinds = Set(installed.map(\.kind)).intersection(LocationWidgetConfig.kinds)
            if !installedKinds.isEmpty {
                if reloadIfInstalled {
                    for kind in installedKinds { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
                }
                completion()
            } else {
                Task {
                    await LocationWidgetSync.deactivate(session)
                    completion()
                }
            }
        }
    }

    static func handle(_ userInfo: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
        guard userInfo["widget"] as? String == "location" else { return false }
        let store = DoodleWidgetStore.shared
        guard let session = store.session(), session.credential != nil,
              userInfo["recipientProfileId"] as? String == session.profileId else {
            completion(.noData)
            return true
        }
        checkInstallation(session, reloadIfInstalled: true) {
            completion(.noData)
        }
        return true
    }
}

/// Silent push sent to the recipient's devices when a drawing is saved or cleared.
enum DoodleWidgetPush {
    /// Returns false for messages that are not meant for the widget.
    static func handle(_ userInfo: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) -> Bool {
        guard userInfo["widget"] as? String == "doodle" else { return false }
        guard let session = DoodleWidgetStore.shared.session(), session.credential != nil,
              userInfo["recipientProfileId"] as? String == session.profileId else {
            completion(.noData)
            return true
        }
        switch userInfo["action"] as? String {
        case "DOODLE_SAVE", "DOODLE_CLEAR":
            // Both display variants use the same timeline read. Avoid downloading
            // a drawing here and immediately downloading it again in the extension.
            WidgetCenter.shared.getCurrentConfigurations { configurations in
                guard DoodleWidgetStore.shared.session() == session else {
                    completion(.noData)
                    return
                }
                let kinds = Set(DoodleWidgetConfig.kinds)
                let installed = (try? configurations.get()).map { kinds.intersection($0.map(\.kind)) } ?? kinds
                for kind in installed { WidgetCenter.shared.reloadTimelines(ofKind: kind) }
                completion(.noData)
            }
        default:
            completion(.noData)
        }
        return true
    }
}
