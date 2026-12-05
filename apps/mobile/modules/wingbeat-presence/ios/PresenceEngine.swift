import CoreBluetooth
@preconcurrency import CoreLocation
import Foundation
import UIKit

/// What the module (WingbeatPresenceModule) calls, without naming the iOS 17 class.
@MainActor
protocol PresenceEngineAPI: AnyObject {
  var onChange: (() -> Void)? { get set }
  func status() -> [String: Any]
  func configure(_ next: [String: Any])
  func setEnabled(_ on: Bool)
  func requestAlways() -> String
  func peekQueue(_ limit: Int) -> [[String: Any]]
  func removeFromQueue(_ ids: [String]) -> Int
  func recentEvents(_ limit: Int) -> [[String: Any]]
  func noteUpload(_ info: [String: Any])
}

/// The engine, or nil below iOS 17.
@MainActor
func presenceEngine() -> PresenceEngineAPI? {
  if #available(iOS 17.0, *) { return PresenceEngine.shared }
  return nil
}

/// The kinds of event recorded: PRESENCE_EVENT_KINDS in packages/core/src/api/presence-requests.ts,
/// which the server checks each upload against (a kind it doesn't know is refused).
enum PresenceEventKind: String {
  case beaconEnter = "beacon_enter"
  case beaconExit = "beacon_exit"
  case beaconState = "beacon_state"
  case beaconRange = "beacon_range"
  case location
  case locationStart = "location_start"
  case locationStop = "location_stop"
  case monitoringOn = "monitoring_on"
  case monitoringOff = "monitoring_off"
  case bluetooth
  case launch
  case authorization
}

/// Passive matching, iteration 1: the data-collection test (docs/mobile-app-plan.md,
/// Decision 5). Records what the phone observes and interprets nothing:
///
/// - one CLMonitor beacon condition per aircraft (the fleet UUID and major, the aircraft's
///   minor). The monitor is reopened by name at every launch (PresenceAppDelegateSubscriber),
///   so the event that relaunched the app is delivered;
/// - a brief ranging on each beacon event, for the beacons' signal strength (CLMonitor has none);
/// - live location updates in a background activity session, started by a beacon coming into
///   range, kept while any beacon is in range or the phone moves fast, stopped about 15 minutes
///   after neither; one fix a minute is kept;
/// - diagnostics: launches and their reason, authorization and Bluetooth changes, battery.
///
/// Every event goes to the on-disk queue (PresenceStore) first; JS uploads it when it runs.
/// Everything here runs on the main thread: the location manager and the Bluetooth manager
/// are created on it, so their delegates are called on it.
@available(iOS 17.0, *)
@MainActor
final class PresenceEngine: NSObject, CLLocationManagerDelegate, CBCentralManagerDelegate, PresenceEngineAPI {
  static let shared = PresenceEngine()

  /// Letters and digits only: CLMonitor's init aborts the app ("Monitor name is not valid") on
  /// any other character, such as a hyphen, space or dot.
  private static let monitorName = "WingbeatPresence"
  /// Ranging after each beacon event, in seconds: inside the ~10 s a background wake gets.
  private static let rangingSeconds: UInt64 = 5
  private static let fixInterval: TimeInterval = 60
  /// Out of range of every beacon and not moving fast for this long: location stops.
  private static let idleStop: TimeInterval = 15 * 60
  /// Faster than this (m/s, about 18 mph) counts as moving fast (driving, taxiing, flying).
  private static let fastSpeed: CLLocationSpeed = 8
  /// The configuration keys configure() replaces and status() reports.
  private static let configKeys = ["accountId", "host", "uuid", "major", "beacons"]

  let store = PresenceStore()
  /// Tells JS something changed (set by the module).
  var onChange: (() -> Void)?

  private let manager = CLLocationManager()
  private var central: CBCentralManager?
  private var monitor: CLMonitor?
  private var opening = false
  /// Each condition's last state by identifier.
  private var states: [String: CLMonitor.Event.State] = [:]
  private var started = false
  private var wantsAlways = false

  private var locationTask: Task<Void, Never>?
  private var watchdog: Task<Void, Never>?
  private var session: CLBackgroundActivitySession?
  private var lastFixKept: TimeInterval = 0
  private var lastInRange: TimeInterval = 0
  private var lastMovingFast: TimeInterval = 0
  private var lastStationary: Bool?
  private var lastNoFixReasons: [String] = []

  private var rangingConstraint: CLBeaconIdentityConstraint?
  /// Ends the current ranging after rangingSeconds (cancelled when it ends sooner).
  private var rangingTimer: Task<Void, Never>?
  private var rangeSamples: [Int: [(rssi: Int, proximity: Int, accuracy: Double)]] = [:]
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  override init() {
    super.init()
    manager.delegate = self
    UIDevice.current.isBatteryMonitoringEnabled = true
  }

  // MARK: Configuration

  /// The stored configuration: enabled, accountId, host, uuid, major, beacons [{minor, tail}].
  /// Kept in memory once read, since every event reads it; saveConfig writes both.
  private var configCache: [String: Any]?
  var config: [String: Any] {
    if let configCache { return configCache }
    let c = store.dictionary("config") ?? [:]
    configCache = c
    return c
  }
  private func saveConfig(_ c: [String: Any]) {
    store.setDictionary(c, "config")
    configCache = store.dictionary("config") ?? [:]
  }
  var enabled: Bool { config["enabled"] as? Bool ?? false }

  private var fleetUUID: UUID? { (config["uuid"] as? String).flatMap { UUID(uuidString: $0) } }
  /// The stored major and minors as 16-bit values; one out of range is left out (never trapped
  /// on: start() reads them at every launch).
  private var major: CLBeaconMajorValue? {
    (config["major"] as? NSNumber).flatMap { CLBeaconMajorValue(exactly: $0.intValue) }
  }
  private var configuredBeacons: [[String: Any]] { (config["beacons"] as? [[String: Any]]) ?? [] }
  private var beacons: [(minor: CLBeaconMinorValue, tail: String)] {
    configuredBeacons.compactMap { b in
      guard let minor = (b["minor"] as? NSNumber).flatMap({ CLBeaconMinorValue(exactly: $0.intValue) }) else { return nil }
      return (minor, b["tail"] as? String ?? "")
    }
  }

  /// Stores the account, fleet identity and beacons (enabled is left as it is) and, while
  /// enabled, re-registers the conditions.
  func configure(_ next: [String: Any]) {
    var c = config
    for key in Self.configKeys { c[key] = next[key] ?? NSNull() }
    saveConfig(c.filter { !($0.value is NSNull) })
    if enabled { Task { await self.syncConditions(reason: "reconfigured") } }
    onChange?()
  }

  func setEnabled(_ on: Bool) {
    guard on != enabled else { return }
    var c = config
    c["enabled"] = on
    saveConfig(c)
    if on {
      startBluetooth()
      openMonitor(reason: "switched_on")
    } else {
      Task {
        await self.syncConditions(reason: "switched_off")
        self.stopRanging()
        self.stopLocation(reason: "switched_off")
        // The monitor stays open (with no conditions) for switching on again: CLMonitor allows
        // one instance per name.
        self.central = nil
        self.record(.monitoringOff, detail: ["reason": "switched_off"])
      }
    }
    onChange?()
  }

  // MARK: Launch

  /// Called once at launch (didFinishLaunching): reopens the monitor so a pending event is
  /// delivered, and records why the app launched. Switched off, it records nothing.
  func start(launchReason: String) {
    guard !started else { return }
    started = true
    guard enabled else { return }
    record(.launch, detail: ["reason": launchReason, "app_state": appState()])
    startBluetooth()
    openMonitor(reason: "launch")
  }

  // MARK: Monitor

  private func openMonitor(reason: String) {
    if monitor != nil {
      Task { await self.syncConditions(reason: reason) }
      return
    }
    guard !opening else { return }
    opening = true
    Task {
      let m = await CLMonitor(Self.monitorName)
      // The events sequence first, before any condition changes, so the event that relaunched
      // the app is delivered to it.
      let events = await m.events
      self.monitor = m
      self.opening = false
      Task { await self.listen(events) }
      await self.syncConditions(reason: reason)
    }
  }

  private func listen(_ events: CLMonitor.Events) async {
    do {
      for try await event in events {
        handle(identifier: event.identifier, state: event.state, date: event.date)
      }
      record(.monitoringOff, detail: ["reason": "events_ended"])
    } catch {
      record(.monitoringOff, detail: ["reason": "events_failed", "error": String(describing: error)])
    }
    // Nothing cancels this task (switching off removes the conditions and keeps the monitor),
    // so it ends only when the sequence does. The monitor is kept, not reopened: CLMonitor
    // aborts the app on opening a name another instance still holds ("Monitor named … is
    // already in use"), and the old one's release isn't immediate. Events resume at the next
    // launch, which opens it again.
  }

  /// Makes the registered conditions the configured ones (none when switched off), then reads
  /// each record's last state: a beacon already in range shows as satisfied.
  private func syncConditions(reason: String) async {
    guard let m = monitor else { return }
    var wanted: [String: CLMonitor.BeaconIdentityCondition] = [:]
    let configured = beacons
    if enabled, let uuid = fleetUUID, let major {
      for b in configured {
        let id = Self.identifier(uuid: uuid, major: major, minor: b.minor)
        wanted[id] = CLMonitor.BeaconIdentityCondition(uuid: uuid, major: major, minor: b.minor)
      }
    }
    let existing = await m.identifiers
    for id in existing where wanted[id] == nil {
      await m.remove(id)
      states[id] = nil
    }
    for (id, condition) in wanted where !existing.contains(id) {
      await m.add(condition, identifier: id, assuming: .unsatisfied)
    }
    var satisfied: [Int] = []
    for id in await m.identifiers {
      if let r = await m.record(for: id) {
        let state = r.lastEvent.state
        states[id] = state
        if state == .satisfied, let minor = Self.minor(of: id) { satisfied.append(minor) }
      }
    }
    guard enabled else { onChange?(); return }
    var detail: [String: Any] = [
      "reason": reason, "conditions": wanted.count, "in_range": satisfied.sorted(),
      "authorization": authorizationName(), "bluetooth": bluetoothName(),
    ]
    // A stored major or minor that isn't 16 bits (never expected: the server checks them).
    let invalid = configuredBeacons.count - configured.count + (config["major"] != nil && major == nil ? 1 : 0)
    if invalid > 0 { detail["invalid_ids"] = invalid }
    record(.monitoringOn, detail: detail)
    if !satisfied.isEmpty {
      lastInRange = now()
      startLocation(reason: "in_range_at_" + reason)
    }
  }

  private func handle(identifier: String, state: CLMonitor.Event.State, date: Date) {
    guard enabled else { return }
    let previous = states[identifier]
    states[identifier] = state
    let kind: PresenceEventKind
    switch state {
    case .satisfied: kind = .beaconEnter
    case .unsatisfied: kind = .beaconExit
    default: kind = .beaconState
    }
    var detail: [String: Any] = ["state": Self.stateName(state), "delivered": now(), "app_state": appState()]
    if let previous { detail["previous"] = Self.stateName(previous) }
    record(kind, t: date.timeIntervalSince1970, minor: Self.minor(of: identifier), detail: detail)
    startRanging()
    if state == .satisfied || state == .unsatisfied { lastInRange = now() }
    if state == .satisfied { startLocation(reason: "beacon_enter") }
  }

  // MARK: Ranging (signal strength)

  private func startRanging() {
    guard rangingConstraint == nil, let uuid = fleetUUID, let major else { return }
    guard CLLocationManager.isRangingAvailable() else {
      record(.beaconRange, detail: ["samples": 0, "error": "ranging_unavailable"])
      return
    }
    beginBackgroundWindow()
    let constraint = CLBeaconIdentityConstraint(uuid: uuid, major: major)
    rangingConstraint = constraint
    rangeSamples = [:]
    manager.startRangingBeacons(satisfying: constraint)
    rangingTimer = Task {
      try? await Task.sleep(nanoseconds: Self.rangingSeconds * 1_000_000_000)
      if Task.isCancelled { return }
      self.stopRanging()
    }
  }

  private func stopRanging() {
    guard let constraint = rangingConstraint else { return }
    rangingTimer?.cancel()
    rangingTimer = nil
    manager.stopRangingBeacons(satisfying: constraint)
    rangingConstraint = nil
    if rangeSamples.isEmpty {
      record(.beaconRange, detail: ["samples": 0])
    }
    for (minor, samples) in rangeSamples.sorted(by: { $0.key < $1.key }) {
      // An RSSI of 0 is a beacon heard too little to measure.
      let rssis = samples.map { $0.rssi }.filter { $0 != 0 }
      let best = rssis.max()
      var detail: [String: Any] = ["samples": samples.count, "measured": rssis.count]
      if !rssis.isEmpty { detail["mean_rssi"] = Double(rssis.reduce(0, +)) / Double(rssis.count) }
      if let last = samples.last { detail["proximity"] = last.proximity; detail["accuracy_m"] = last.accuracy }
      record(.beaconRange, minor: minor, rssi: best, detail: detail)
    }
    rangeSamples = [:]
    endBackgroundWindow()
  }

  nonisolated func locationManager(
    _ manager: CLLocationManager, didRange beacons: [CLBeacon], satisfying beaconConstraint: CLBeaconIdentityConstraint
  ) {
    let samples = beacons.map { (minor: $0.minor.intValue, rssi: $0.rssi, proximity: $0.proximity.rawValue, accuracy: $0.accuracy) }
    MainActor.assumeIsolated {
      for s in samples {
        self.rangeSamples[s.minor, default: []].append((s.rssi, s.proximity, s.accuracy))
      }
    }
  }

  nonisolated func locationManager(
    _ manager: CLLocationManager, didFailRangingFor beaconConstraint: CLBeaconIdentityConstraint, error: Error
  ) {
    let message = String(describing: error)
    MainActor.assumeIsolated {
      self.record(.beaconRange, detail: ["samples": 0, "error": message])
    }
  }

  // MARK: Location

  private func startLocation(reason: String) {
    guard locationTask == nil else { return }
    session = CLBackgroundActivitySession()
    lastStationary = nil
    record(.locationStart, detail: ["reason": reason, "app_state": appState(), "authorization": authorizationName()])
    locationTask = Task {
      var stop: (reason: String, error: String?) = ("updates_ended", nil)
      do {
        for try await update in CLLocationUpdate.liveUpdates() {
          if Task.isCancelled { return }
          self.handle(update: update)
        }
      } catch {
        stop = ("updates_failed", String(describing: error))
      }
      // Ended on its own (stopLocation cancels it first): clear it, so the next beacon event
      // starts location again.
      if !Task.isCancelled { self.stopLocation(reason: stop.reason, error: stop.error) }
    }
    watchdog = Task {
      while true {
        try? await Task.sleep(nanoseconds: 60 * 1_000_000_000)
        if Task.isCancelled { return }
        self.checkIdle()
      }
    }
  }

  private func handle(update: CLLocationUpdate) {
    let t = now()
    let stationary = update.isStationary
    guard let loc = update.location else {
      let why = Self.noFixReasons(update)
      if stationary != lastStationary || why != lastNoFixReasons {
        var detail: [String: Any] = ["no_fix": true, "stationary": stationary]
        if !why.isEmpty { detail["why"] = why }
        record(.location, detail: detail)
      }
      lastStationary = stationary
      lastNoFixReasons = why
      return
    }
    lastNoFixReasons = []
    if loc.speed >= Self.fastSpeed { lastMovingFast = t }
    let stationaryChanged = stationary != lastStationary
    lastStationary = stationary
    guard t - lastFixKept >= Self.fixInterval || stationaryChanged else { return }
    lastFixKept = t
    record(.location, t: loc.timestamp.timeIntervalSince1970,
           lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, accuracy: loc.horizontalAccuracy,
           detail: [
             "speed": loc.speed, "course": loc.course, "altitude": loc.altitude,
             "vertical_accuracy": loc.verticalAccuracy, "stationary": stationary, "app_state": appState(),
           ])
  }

  private func checkIdle() {
    let t = now()
    if states.values.contains(.satisfied) { lastInRange = t; return }
    if t - max(lastInRange, lastMovingFast) > Self.idleStop { stopLocation(reason: "idle") }
  }

  private func stopLocation(reason: String, error: String? = nil) {
    guard locationTask != nil else { return }
    locationTask?.cancel()
    locationTask = nil
    watchdog?.cancel()
    watchdog = nil
    session?.invalidate()
    session = nil
    var detail: [String: Any] = ["reason": reason]
    if let error { detail["error"] = error }
    record(.locationStop, detail: detail)
  }

  // MARK: Authorization

  /// Asks for When In Use and then Always (iOS asks for them in two steps); answers the status
  /// now. Its changes come as onChange.
  func requestAlways() -> String {
    switch manager.authorizationStatus {
    case .notDetermined:
      wantsAlways = true
      manager.requestWhenInUseAuthorization()
    case .authorizedWhenInUse:
      manager.requestAlwaysAuthorization()
    default:
      break
    }
    return authorizationName()
  }

  nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
    MainActor.assumeIsolated { self.authorizationChanged() }
  }

  private func authorizationChanged() {
    let name = authorizationName()
    if wantsAlways && manager.authorizationStatus == .authorizedWhenInUse {
      wantsAlways = false
      manager.requestAlwaysAuthorization()
    }
    if name != store.string("authorization") {
      store.setString(name, "authorization")
      if enabled { record(.authorization, detail: ["status": name, "precise": manager.accuracyAuthorization == .fullAccuracy]) }
    }
    onChange?()
  }

  func authorizationName() -> String {
    switch manager.authorizationStatus {
    case .notDetermined: return "not_determined"
    case .restricted: return "restricted"
    case .denied: return "denied"
    case .authorizedAlways: return "always"
    case .authorizedWhenInUse: return "when_in_use"
    @unknown default: return "unknown"
    }
  }

  // MARK: Bluetooth

  private func startBluetooth() {
    guard central == nil else { return }
    central = CBCentralManager(delegate: self, queue: nil, options: [CBCentralManagerOptionShowPowerAlertKey: false])
  }

  nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
    MainActor.assumeIsolated { self.bluetoothChanged() }
  }

  private func bluetoothChanged() {
    let name = bluetoothName()
    if name != store.string("bluetooth") {
      store.setString(name, "bluetooth")
      if enabled { record(.bluetooth, detail: ["state": name]) }
    }
    onChange?()
  }

  func bluetoothName() -> String {
    guard let central else { return "not_checked" }
    switch central.state {
    case .poweredOn: return "on"
    case .poweredOff: return "off"
    case .unauthorized: return "unauthorized"
    case .unsupported: return "unsupported"
    case .resetting: return "resetting"
    case .unknown: return "unknown"
    @unknown default: return "unknown"
    }
  }

  // MARK: Status and queue (for JS)

  func status() -> [String: Any] {
    let c = config
    var conditions: [[String: Any]] = []
    for entry in states.sorted(by: { $0.key < $1.key }) {
      var d: [String: Any] = ["identifier": entry.key, "state": Self.stateName(entry.value)]
      if let minor = Self.minor(of: entry.key) { d["minor"] = minor }
      conditions.append(d)
    }
    var s: [String: Any] = [
      "supported": true,
      "enabled": enabled,
      "authorization": authorizationName(),
      "precise": manager.accuracyAuthorization == .fullAccuracy,
      "bluetooth": bluetoothName(),
      "backgroundRefresh": UIApplication.shared.backgroundRefreshStatus == .available,
      "locationActive": locationTask != nil,
      "queueSize": store.queue.count,
      "dropped": store.dropped,
      "writeFailures": store.writeFailures,
      "conditions": conditions,
    ]
    for key in Self.configKeys { if let v = c[key] { s[key] = v } }
    if let lastUpload = store.dictionary("lastUpload") { s["lastUpload"] = lastUpload }
    return s
  }

  /// Stores the last upload's result for status(). No onChange: JS's uploader listens to that,
  /// and a failed upload would start the next one at once.
  func noteUpload(_ info: [String: Any]) {
    store.setDictionary(info, "lastUpload")
  }

  func peekQueue(_ limit: Int) -> [[String: Any]] { Array(store.queue.prefix(max(0, limit))) }
  func removeFromQueue(_ ids: [String]) -> Int { store.remove(ids: Set(ids)) }
  func recentEvents(_ limit: Int) -> [[String: Any]] { Array(store.recent.suffix(max(0, limit)).reversed()) }

  // MARK: Recording

  /// Queues an event. Numbers JSON can't hold (NaN, infinity) are left out, so the event is
  /// still stored.
  func record(
    _ kind: PresenceEventKind, t: TimeInterval? = nil, minor: Int? = nil,
    lat: Double? = nil, lon: Double? = nil, accuracy: Double? = nil, rssi: Int? = nil, detail: [String: Any] = [:]
  ) {
    var time = now()
    if let t, t.isFinite { time = t }
    var e: [String: Any] = ["id": UUID().uuidString.lowercased(), "kind": kind.rawValue, "t": time]
    if let minor { e["minor"] = minor }
    if let lat, let lon, lat.isFinite, lon.isFinite { e["lat"] = lat; e["lon"] = lon }
    if let accuracy, accuracy.isFinite, accuracy >= 0 { e["accuracy_m"] = accuracy }
    if let rssi { e["rssi"] = rssi }
    let level = UIDevice.current.batteryLevel
    if level >= 0 { e["battery"] = (Double(level) * 100).rounded() / 100 }
    var d = detail
    d["charging"] = UIDevice.current.batteryState == .charging || UIDevice.current.batteryState == .full
    e["detail"] = d.compactMapValues(Self.jsonSafe)
    store.append(e)
    onChange?()
  }

  // MARK: Helpers

  private func beginBackgroundWindow() {
    guard backgroundTask == .invalid else { return }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "wingbeat-presence") { [weak self] in
      MainActor.assumeIsolated {
        self?.stopRanging()
        self?.endBackgroundWindow()
      }
    }
  }

  private func endBackgroundWindow() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  private func now() -> TimeInterval { Date().timeIntervalSince1970 }

  /// `value` without numbers JSON can't hold (NaN, infinity), at any depth.
  private static func jsonSafe(_ value: Any) -> Any? {
    // Only a Double itself (a Bool or Int could cast to one).
    if type(of: value) == Double.self, let n = value as? Double { return n.isFinite ? n : nil }
    switch value {
    case let d as [String: Any]: return d.compactMapValues(jsonSafe)
    case let a as [Any]: return a.compactMap(jsonSafe)
    default: return value
    }
  }

  /// Why a live update has no location (iOS 18 says; earlier, nothing).
  private static func noFixReasons(_ update: CLLocationUpdate) -> [String] {
    guard #available(iOS 18.0, *) else { return [] }
    var why: [String] = []
    if update.authorizationDenied { why.append("authorization_denied") }
    if update.authorizationDeniedGlobally { why.append("location_services_off") }
    if update.authorizationRestricted { why.append("authorization_restricted") }
    if update.insufficientlyInUse { why.append("insufficiently_in_use") }
    if update.locationUnavailable { why.append("location_unavailable") }
    return why
  }

  private func appState() -> String {
    switch UIApplication.shared.applicationState {
    case .active: return "active"
    case .inactive: return "inactive"
    case .background: return "background"
    @unknown default: return "unknown"
    }
  }

  private static func identifier(uuid: UUID, major: CLBeaconMajorValue, minor: CLBeaconMinorValue) -> String {
    "\(uuid.uuidString.lowercased())/\(major)/\(minor)"
  }

  private static func minor(of identifier: String) -> Int? {
    identifier.split(separator: "/").last.flatMap { Int($0) }
  }

  private static func stateName(_ state: CLMonitor.Event.State) -> String {
    switch state {
    case .satisfied: return "satisfied"
    case .unsatisfied: return "unsatisfied"
    case .unknown: return "unknown"
    default: return "unmonitored"
    }
  }
}
