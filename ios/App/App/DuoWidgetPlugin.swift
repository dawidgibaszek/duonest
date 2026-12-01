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
        let previous = store.session()
        store.setSession(session)
        if session != nil {
            let partnerName = call.getString("partnerName") ?? ""
            store.update { $0.partnerName = partnerName }
        }
        let sessionChanged = store.session() != previous
        if !hasReloadedDoodle || sessionChanged {
            hasReloadedDoodle = true
            WidgetReloader.reload(DoodleWidgetConfig.kind)
        }
        if sessionChanged {
            if previous?.sameAccount(session) != true { WidgetReloader.reload(PetWidgetConfig.kind) }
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
        if store.setDoodle(doodle, session: session) { WidgetReloader.reload(DoodleWidgetConfig.kind) }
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
        if result.reload { WidgetCenter.shared.reloadTimelines(ofKind: PetWidgetConfig.kind) }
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
