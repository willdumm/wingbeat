import Foundation

/// What the module keeps between launches: its configuration (UserDefaults), and the events it
/// recorded, written to disk before anything else so a relaunch or a kill loses none. `queue`
/// is what's not uploaded yet (JS removes events once the server has them); `recent` is the
/// last few hundred, for the test page's event log. Readable while the phone is locked
/// (complete until first unlock), since the events arrive in the background. An event that
/// can't be kept (not JSON, the queue full, or the file not written) is counted in `dropped`.
///
/// Each append rewrites the queue file: it's normally a few events (JS uploads it within
/// seconds when it can), and only grows while the phone is offline.
final class PresenceStore {
  static let maxQueue = 10_000
  static let maxRecent = 300

  private let queueURL: URL
  private let recentURL: URL
  private let defaults = UserDefaults.standard
  private(set) var queue: [[String: Any]] = []
  private(set) var recent: [[String: Any]] = []

  init() {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("wingbeat-presence", isDirectory: true)
    try? FileManager.default.createDirectory(
      at: base, withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
    queueURL = base.appendingPathComponent("queue.json")
    recentURL = base.appendingPathComponent("recent.json")
    queue = Self.read(queueURL)
    recent = Self.read(recentURL)
  }

  func append(_ event: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(event) else { countDropped(1); return }
    queue.append(event)
    if queue.count > Self.maxQueue {
      countDropped(queue.count - Self.maxQueue)
      queue.removeFirst(queue.count - Self.maxQueue)
    }
    recent.append(event)
    if recent.count > Self.maxRecent { recent.removeFirst(recent.count - Self.maxRecent) }
    if !Self.write(queue, to: queueURL) { countDropped(1) }
    _ = Self.write(recent, to: recentURL)
  }

  /// Removes the uploaded events; answers how many are left.
  func remove(ids: Set<String>) -> Int {
    queue.removeAll { ids.contains($0["id"] as? String ?? "") }
    _ = Self.write(queue, to: queueURL)
    return queue.count
  }

  /// Events lost since the test was installed (see the class comment).
  var dropped: Int { defaults.integer(forKey: "wingbeat.presence.dropped") }

  private func countDropped(_ n: Int) {
    defaults.set(dropped + n, forKey: "wingbeat.presence.dropped")
  }

  // MARK: Key-value state

  func dictionary(_ key: String) -> [String: Any]? { defaults.dictionary(forKey: "wingbeat.presence." + key) }
  func setDictionary(_ value: [String: Any]?, _ key: String) { defaults.set(value, forKey: "wingbeat.presence." + key) }
  func string(_ key: String) -> String? { defaults.string(forKey: "wingbeat.presence." + key) }
  func setString(_ value: String?, _ key: String) { defaults.set(value, forKey: "wingbeat.presence." + key) }

  // MARK: Files

  private static func read(_ url: URL) -> [[String: Any]] {
    guard let data = try? Data(contentsOf: url),
          let array = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
    return array
  }

  /// Whether it was written.
  private static func write(_ events: [[String: Any]], to url: URL) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: events) else { return false }
    do {
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }
}
