import ExpoModulesCore

/// The presence engine for JS (modules/wingbeat-presence/index.ts). Every call runs on the main
/// thread (runOnQueue(.main)), where the engine lives. Below iOS 17 only isSupported (false) and
/// getStatus work; the rest answer a fallback.
public class WingbeatPresenceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WingbeatPresence")

    Events("onChange")

    OnCreate {
      DispatchQueue.main.async { [weak self] in
        // assumeIsolated is iOS 17 and later, as is the engine.
        guard #available(iOS 17.0, *) else { return }
        MainActor.assumeIsolated {
          // A Void closure: an optional-chained assignment would make the result unused.
          if let engine = presenceEngine() {
            engine.onChange = { self?.sendEvent("onChange", [:]) }
          }
        }
      }
    }

    Function("isSupported") { () -> Bool in
      if #available(iOS 17.0, *) { return true }
      return false
    }

    AsyncFunction("getStatus") { (promise: Promise) in
      withEngine(promise, unsupported: ["supported": false] as [String: Any]) { $0.status() }
    }.runOnQueue(.main)

    AsyncFunction("configure") { (config: [String: Any], promise: Promise) in
      withEngine(promise, unsupported: nil) { $0.configure(config); return nil }
    }.runOnQueue(.main)

    AsyncFunction("setEnabled") { (on: Bool, promise: Promise) in
      withEngine(promise, unsupported: nil) { $0.setEnabled(on); return nil }
    }.runOnQueue(.main)

    AsyncFunction("requestAlwaysAuthorization") { (promise: Promise) in
      withEngine(promise, unsupported: "unsupported") { $0.requestAlways() }
    }.runOnQueue(.main)

    /// The oldest `limit` events not uploaded yet.
    AsyncFunction("peekQueue") { (limit: Int, promise: Promise) in
      withEngine(promise, unsupported: [] as [[String: Any]]) { $0.peekQueue(limit) }
    }.runOnQueue(.main)

    /// Removes the events the server has; answers how many are left.
    AsyncFunction("removeFromQueue") { (ids: [String], promise: Promise) in
      withEngine(promise, unsupported: 0) { $0.removeFromQueue(ids) }
    }.runOnQueue(.main)

    /// The newest `limit` events recorded, newest first, uploaded or not.
    AsyncFunction("recentEvents") { (limit: Int, promise: Promise) in
      withEngine(promise, unsupported: [] as [[String: Any]]) { $0.recentEvents(limit) }
    }.runOnQueue(.main)

    AsyncFunction("noteUpload") { (info: [String: Any], promise: Promise) in
      withEngine(promise, unsupported: nil) { $0.noteUpload(info); return nil }
    }.runOnQueue(.main)
  }
}

/// Resolves `promise` with `body`'s answer from the engine, or with `unsupported` below iOS 17.
/// Called on the main queue (each function's runOnQueue(.main)).
private func withEngine(_ promise: Promise, unsupported: Any?, _ body: @MainActor (PresenceEngineAPI) -> Any?) {
  // assumeIsolated is iOS 17 and later, as is the engine.
  guard #available(iOS 17.0, *) else {
    promise.resolve(unsupported)
    return
  }
  MainActor.assumeIsolated {
    if let engine = presenceEngine() {
      promise.resolve(body(engine))
    } else {
      promise.resolve(unsupported)
    }
  }
}
