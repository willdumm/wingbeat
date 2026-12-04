-- Passive matching, iteration 1: the data-collection test (docs/mobile-app-plan.md,
-- Decision 5). Nothing reads these yet but the presence routes: the app uploads what the
-- phone observed, and the admin export hands it to the analysis.

-- The aircraft's iBeacon minor (the fleet's UUID and major are the beacon_uuid and
-- beacon_major settings). aircraft has no edit_history triggers, so a plain ADD COLUMN.
ALTER TABLE aircraft ADD COLUMN beacon_minor INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS aircraft_beacon_minor ON aircraft(beacon_minor) WHERE beacon_minor IS NOT NULL;

-- One row per event a phone recorded. aircraft_tail is the beacon minor's aircraft when the
-- event was stored (moving a beacon later doesn't change past evidence); minor is kept as
-- sent, so a beacon with no aircraft still shows up. session_id is the app install that sent
-- it. detail is JSON with the test-only diagnostics (launch reason, Bluetooth state,
-- authorization, speed, …). An upload's as_of is stored as a kind = 'as_of' row.
CREATE TABLE IF NOT EXISTS presence_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id      INTEGER REFERENCES sessions(id) ON DELETE SET NULL,
  client_event_id TEXT    NOT NULL,
  kind            TEXT    NOT NULL,
  t               INTEGER NOT NULL,
  minor           INTEGER,
  aircraft_tail   TEXT REFERENCES aircraft(tail_number) ON DELETE SET NULL,
  lat             REAL,
  lon             REAL,
  accuracy_m      REAL,
  rssi            INTEGER,
  battery         REAL,
  detail          TEXT,
  received_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_id, client_event_id)
);

CREATE INDEX IF NOT EXISTS presence_events_t ON presence_events(t);
