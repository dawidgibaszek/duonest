import UIKit
import Capacitor
import UserNotifications

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // Capacitor forwards launch URLs on the bridge's first appearance.
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        let viewController = DuoBridgeViewController()
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = viewController
        window?.makeKeyAndVisible()

        if let response = connectionOptions.notificationResponse,
           response.notification.request.trigger is UNPushNotificationTrigger {
            viewController.loadViewIfNeeded()
            viewController.bridge?.notificationRouter.pushNotificationHandler?.didReceive(response: response)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        DuoLocationPlugin.shared.sharingDidBecomeActive()
        DuoLocationHistory.shared.becameActive()
        LocationWidgetPush.checkInstallation()
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
