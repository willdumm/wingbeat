import ExpoModulesCore
import UIKit

/// Reopens the presence monitor at every launch, before JS runs, so the beacon event that
/// relaunched the app in the background is delivered (CLMonitor hands pending events to the
/// monitor opened with the same name).
public class PresenceAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if #available(iOS 17.0, *) {
      let reason: String
      if launchOptions?[.location] != nil {
        reason = "location"
      } else if application.applicationState == .background {
        reason = "background"
      } else {
        reason = "user"
      }
      PresenceEngine.shared.start(launchReason: reason)
    }
    return true
  }
}
