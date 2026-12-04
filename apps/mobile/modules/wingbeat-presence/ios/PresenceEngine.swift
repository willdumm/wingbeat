import CoreBluetooth
@preconcurrency import CoreLocation
import Foundation
import UIKit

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
final class PresenceEngine: NSObject, CLLocationManagerDelegate, CBCentralManagerDelegate {
  static let shared = PresenceEngine()

  private static let monitorName = "wingbeat-presence"
  /// Ranging after each beacon event, in seconds: inside the ~10 s a background wake gets.
  private static let rangingSeconds: UInt64 = 5
  private static let fixInterval: TimeInterval = 60
  /// Out of range of every beacon and not moving fast for this long: location stops.
  private static let idleStop: TimeInterval = 15 * 60
  /// Faster than this (m/s, about 18 mph) counts as moving fast (driving, taxiing, flying).
  private static let fastSpeed: CLLocationSpeed = 8

  let store = PresenceStore()
  /// Tells JS something changed (set by the module).
  var onChange: (() -> Void)?

  private let manager = CLLocationManager()
  private var central: CBCentralManager?
  private var monitor: CLMonitor?
  private var opening = false
  private var listenTask: Task<Void, Never>?
  /// Each condition's last state by identifier: satisfied, unsatisfied, unknown, …
  private var states: [String: String] = [:]
  private var started = false
  private var wantsAlways = false

  private var locationTask: Task<Void, Never>?
  private var watchdog: Task<Void, Never>?
  private var session: CLBackgroundActivitySession?
  private var lastFixKept: TimeInterval = 0
  private var lastInRange: TimeInterval = 0
  private var lastMovingFast: TimeInterval = 0
  private var lastStationary: Bool?

  private var rangingConstraint: CLBeaconIdentityConstraint?
  private var rangeSamples: [Int: [(rssi: Int, proximity: Int, accuracy: Double)]] = [:]
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  override init() {
    super.init()
    manager.delegate = self
    UIDevice.current.isBatteryMonitoringEnabled = true
  }

  // MARK: Configuration

  /// The stored configuration: enabled, accountId, host, uuid, major, beacons [{minor, tail}].
  var config: [String: Any] { store.dictionary("config") ?? [:] }
  var enabled: Bool { config["enabled"] as? Bool ?? false }

  private var fleetUUID: UUID? { (config["uuid"] as? String).flatMap { UUID(uuidString: $0) } }
  private var major: Int? { (config["major"] as? NSNumber)?.intValue }
  private var beacons: [(minor: Int, tail: String)] {
    ((config["beacons"] as? [[String: Any]]) ?? []).compactMap { b in
      guard let minor = (b["minor"] as? NSNumber)?.intValue else { return nil }
      return (minor, b["tail"] as? String ?? "")
    }
  }

  /// Stores the account, fleet identity and beacons (enabled is left as it is) and, while
  /// enabled, re-registers the conditions.
  func configure(_ next: [String: Any]) {
    var c = config
    for key in ["accountId", "host", "uuid", "major", "beacons"] { c[key] = next[key] ?? NSNull() }
    store.setDictionary(c.filter { !($0.value is NSNull) }, "config")
    if enabled { Task { await self.syncConditions(reason: "reconfigured") } }
    onChange?()
  }

  func setEnabled(_ on: Bool) {
    guard on != enabled else { return }
    var c = config
    c["enabled"] = on
    store.setDictionary(c, "config")
    if on {
      startBluetooth()
      openMonitor(reason: "switched_on")
    } else {
      Task {
        await self.syncConditions(reason: "switched_off")
        self.stopLocation(reason: "switched_off")
        self.record("monitoring_off", detail: ["reason": "switched_off"])
      }
    }
    onChange?()
  }

  // MARK: Launch

  /// Called once at launch (didFinishLaunching): reopens the monitor so a pending event is
  /// delivered, and records why the app launched.
  func start(launchReason: String) {
    guard !started else { return }
    started = true
    guard enabled else { return }
    record("launch", detail: ["reason": launchReason, "app_state": appState()])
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
      self.monitor = m
      self.opening = false
      self.listenTask = Task { await self.listen(m) }
      await self.syncConditions(reason: reason)
    }
  }

  private func listen(_ m: CLMonitor) async {
    do {
      for try await event in await m.events {
        handle(identifier: event.identifier, state: event.state, date: event.date)
      }
    } catch {
      record("monitoring_off", detail: ["reason": "events_failed", "error": String(describing: error)])
    }
  }

  /// Makes the registered conditions the configured ones (none when switched off), then reads
  /// each record's last state: a beacon already in range shows as satisfied.
  private func syncConditions(reason: String) async {
    guard let m = monitor else { return }
    var wanted: [String: CLMonitor.BeaconIdentityCondition] = [:]
    if enabled, let uuid = fleetUUID, let major {
      for b in beacons {
        let id = Self.identifier(uuid: uuid, major: major, minor: b.minor)
        wanted[id] = CLMonitor.BeaconIdentityCondition(
          uuid: uuid, major: CLBeaconMajorValue(major), minor: CLBeaconMinorValue(b.minor))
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
        let s = Self.stateName(r.lastEvent.state)
        states[id] = s
        if s == "satisfied", let minor = Self.minor(of: id) { satisfied.append(minor) }
      }
    }
    guard enabled else { onChange?(); return }
    record("monitoring_on", detail: [
      "reason": reason, "conditions": wanted.count, "in_range": satisfied.sorted(),
      "authorization": authorizationName(), "bluetooth": bluetoothName(),
    ])
    if !satisfied.isEmpty {
      lastInRange = now()
      startLocation(reason: "in_range_at_" + reason)
    }
  }

  private func handle(identifier: String, state: CLMonitor.Event.State, date: Date) {
    let name = Self.stateName(state)
    let previous = states[identifier]
    states[identifier] = name
    let minor = Self.minor(of: identifier)
    let kind: String
    switch name {
    case "satisfied": kind = "beacon_enter"
    case "unsatisfied": kind = "beacon_exit"
    default: kind = "beacon_state"
    }
    var detail: [String: Any] = ["state": name, "delivered": now(), "app_state": appState()]
    if let previous { detail["previous"] = previous }
    record(kind, t: date.timeIntervalSince1970, minor: minor, detail: detail)
    guard enabled else { return }
    beginBackgroundWindow()
    startRanging()
    if name == "satisfied" || name == "unsatisfied" { lastInRange = now() }
    if name == "satisfied" { startLocation(reason: "beacon_enter") }
  }

  // MARK: Ranging (signal strength)

  private func startRanging() {
    guard rangingConstraint == nil, let uuid = fleetUUID, let major else { return }
    let constraint = CLBeaconIdentityConstraint(uuid: uuid, major: CLBeaconMajorValue(major))
    rangingConstraint = constraint
    rangeSamples = [:]
    manager.startRangingBeacons(satisfying: constraint)
    Task {
      try? await Task.sleep(nanoseconds: Self.rangingSeconds * 1_000_000_000)
      self.stopRanging()
    }
  }

  private func stopRanging() {
    guard let constraint = rangingConstraint else { return }
    manager.stopRangingBeacons(satisfying: constraint)
    rangingConstraint = nil
    if rangeSamples.isEmpty {
      record("beacon_range", detail: ["samples": 0])
    }
    for (minor, samples) in rangeSamples.sorted(by: { $0.key < $1.key }) {
      // An RSSI of 0 is a beacon heard too little to measure.
      let rssis = samples.map { $0.rssi }.filter { $0 != 0 }
      let best = rssis.max()
      var detail: [String: Any] = ["samples": samples.count, "measured": rssis.count]
      if !rssis.isEmpty { detail["mean_rssi"] = Double(rssis.reduce(0, +)) / Double(rssis.count) }
      if let last = samples.last { detail["proximity"] = last.proximity; detail["accuracy_m"] = last.accuracy }
      record("beacon_range", minor: minor, rssi: best, detail: detail)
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
      self.record("beacon_range", detail: ["samples": 0, "error": message])
    }
  }

  // MARK: Location

  private func startLocation(reason: String) {
    guard locationTask == nil else { return }
    session = CLBackgroundActivitySession()
    lastStationary = nil
    record("location_start", detail: ["reason": reason, "app_state": appState(), "authorization": authorizationName()])
    locationTask = Task {
      do {
        for try await update in CLLocationUpdate.liveUpdates() {
          if Task.isCancelled { break }
          self.handle(update: update)
        }
      } catch {
        self.record("location_stop", detail: ["reason": "updates_failed", "error": String(describing: error)])
      }
    }
    watchdog = Task {
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 60 * 1_000_000_000)
        self.checkIdle()
      }
    }
  }

  private func handle(update: CLLocationUpdate) {
    let t = now()
    let stationary = update.isStationary
    guard let loc = update.location else {
      if stationary != lastStationary { record("location", detail: ["no_fix": true, "stationary": stationary]) }
      lastStationary = stationary
      return
    }
    if loc.speed >= Self.fastSpeed { lastMovingFast = t }
    let stationaryChanged = stationary != lastStationary
    lastStationary = stationary
    guard t - lastFixKept >= Self.fixInterval || stationaryChanged else { return }
    lastFixKept = t
    record("location", t: loc.timestamp.timeIntervalSince1970,
           lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, accuracy: loc.horizontalAccuracy,
           detail: [
             "speed": loc.speed, "course": loc.course, "altitude": loc.altitude,
             "vertical_accuracy": loc.verticalAccuracy, "stationary": stationary, "app_state": appState(),
           ])
  }

  private func checkIdle() {
    let t = now()
    if states.values.contains("satisfied") { lastInRange = t; return }
    if t - max(lastInRange, lastMovingFast) > Self.idleStop { stopLocation(reason: "idle") }
  }

  private func stopLocation(reason: String) {
    guard locationTask != nil else { return }
    locationTask?.cancel()
    locationTask = nil
    watchdog?.cancel()
    watchdog = nil
    session?.invalidate()
    session = nil
    record("location_stop", detail: ["reason": reason])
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
      if enabled { record("authorization", detail: ["status": name, "precise": manager.accuracyAuthorization == .fullAccuracy]) }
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
      if enabled { record("bluetooth", detail: ["state": name]) }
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
      var d: [String: Any] = ["identifier": entry.key, "state": entry.value]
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
      "conditions": conditions,
    ]
    for key in ["accountId", "host", "uuid", "major", "beacons"] { if let v = c[key] { s[key] = v } }
    if let lastUpload = store.dictionary("lastUpload") { s["lastUpload"] = lastUpload }
    return s
  }

  func noteUpload(_ info: [String: Any]) {
    store.setDictionary(info, "lastUpload")
    onChange?()
  }

  // MARK: Recording

  func record(
    _ kind: String, t: TimeInterval? = nil, minor: Int? = nil,
    lat: Double? = nil, lon: Double? = nil, accuracy: Double? = nil, rssi: Int? = nil, detail: [String: Any] = [:]
  ) {
    var e: [String: Any] = ["id": UUID().uuidString.lowercased(), "kind": kind, "t": t ?? now()]
    if let minor { e["minor"] = minor }
    if let lat, let lon { e["lat"] = lat; e["lon"] = lon }
    if let accuracy, accuracy >= 0 { e["accuracy_m"] = accuracy }
    if let rssi { e["rssi"] = rssi }
    let level = UIDevice.current.batteryLevel
    if level >= 0 { e["battery"] = (Double(level) * 100).rounded() / 100 }
    var d = detail
    d["charging"] = UIDevice.current.batteryState == .charging || UIDevice.current.batteryState == .full
    e["detail"] = d.filter { value in
      // Only JSON numbers that are finite.
      if let n = value.value as? Double { return n.isFinite }
      return true
    }
    store.append(e)
    onChange?()
  }

  // MARK: Helpers

  private func beginBackgroundWindow() {
    guard backgroundTask == .invalid else { return }
    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "wingbeat-presence") { [weak self] in
      MainActor.assumeIsolated { self?.endBackgroundWindow() }
    }
  }

  private func endBackgroundWindow() {
    guard backgroundTask != .invalid else { return }
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  private func now() -> TimeInterval { Date().timeIntervalSince1970 }

  private func appState() -> String {
    switch UIApplication.shared.applicationState {
    case .active: return "active"
    case .inactive: return "inactive"
    case .background: return "background"
    @unknown default: return "unknown"
    }
  }

  private static func identifier(uuid: UUID, major: Int, minor: Int) -> String {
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
