import ExpoModulesCore

/// The presence engine for JS (modules/wingbeat-presence/index.ts). Every call runs on the main
/// thread, where the engine lives. Below iOS 17 only isSupported (false) and getStatus work.
public class WingbeatPresenceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WingbeatPresence")

    Events("onChange")

    OnCreate {
      DispatchQueue.main.async { [weak self] in
        guard #available(iOS 17.0, *) else { return }
        MainActor.assumeIsolated {
          PresenceEngine.shared.onChange = { [weak self] in self?.sendEvent("onChange", [:]) }
        }
      }
    }

    Function("isSupported") { () -> Bool in
      if #available(iOS 17.0, *) { return true }
      return false
    }

    AsyncFunction("getStatus") { (promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { promise.resolve(PresenceEngine.shared.status()) }
      } else {
        promise.resolve(["supported": false])
      }
    }.runOnQueue(.main)

    AsyncFunction("configure") { (config: [String: Any], promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { PresenceEngine.shared.configure(config) }
      }
      promise.resolve(nil)
    }.runOnQueue(.main)

    AsyncFunction("setEnabled") { (on: Bool, promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { PresenceEngine.shared.setEnabled(on) }
      }
      promise.resolve(nil)
    }.runOnQueue(.main)

    AsyncFunction("requestAlwaysAuthorization") { (promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { promise.resolve(PresenceEngine.shared.requestAlways()) }
      } else {
        promise.resolve("unsupported")
      }
    }.runOnQueue(.main)

    /// The oldest `limit` events not uploaded yet.
    AsyncFunction("peekQueue") { (limit: Int, promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { promise.resolve(Array(PresenceEngine.shared.store.queue.prefix(max(0, limit)))) }
      } else {
        promise.resolve([])
      }
    }.runOnQueue(.main)

    /// Removes the events the server has; answers how many are left.
    AsyncFunction("removeFromQueue") { (ids: [String], promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { promise.resolve(PresenceEngine.shared.store.remove(ids: Set(ids))) }
      } else {
        promise.resolve(0)
      }
    }.runOnQueue(.main)

    /// The newest `limit` events recorded, newest first, uploaded or not.
    AsyncFunction("recentEvents") { (limit: Int, promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { promise.resolve(Array(PresenceEngine.shared.store.recent.suffix(max(0, limit)).reversed())) }
      } else {
        promise.resolve([])
      }
    }.runOnQueue(.main)

    AsyncFunction("noteUpload") { (info: [String: Any], promise: Promise) in
      if #available(iOS 17.0, *) {
        MainActor.assumeIsolated { PresenceEngine.shared.noteUpload(info) }
      }
      promise.resolve(nil)
    }.runOnQueue(.main)
  }
}
