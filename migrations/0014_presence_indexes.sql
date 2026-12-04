-- presence_events' ON DELETE SET NULL columns (0013): without an index, every session delete
-- (sign-out, expiry) and aircraft delete scans the whole table, which grows by a row a
-- minute per phone while the test runs.
CREATE INDEX IF NOT EXISTS presence_events_session ON presence_events(session_id);
CREATE INDEX IF NOT EXISTS presence_events_aircraft ON presence_events(aircraft_tail);
-- The upload's per-user daily cap counts a user's rows received in the last day.
CREATE INDEX IF NOT EXISTS presence_events_user_received ON presence_events(user_id, received_at);
