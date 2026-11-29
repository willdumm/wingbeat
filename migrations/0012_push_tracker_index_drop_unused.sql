-- Sending a tracker's push looks its subscribers up by event and tracker (src/app-push.ts), and
-- deleting a tracker cascades by tracker_id: both scanned push_session_subscriptions, whose
-- only index starts with session_id.
CREATE INDEX IF NOT EXISTS push_session_subscriptions_tracker ON push_session_subscriptions(tracker_id, event);

-- Unread since v0.10.0: push_subscriptions (per user; 0011 moved it to per device) and
-- basemaps.tile_proxy (unused since v0.8.0 removed the tile proxy). Irreversible: after this,
-- the Worker must stay at v0.10.0 or later (v0.9.0 and earlier read push_subscriptions).
DROP TABLE IF EXISTS push_subscriptions;
-- SQLite has no DROP COLUMN IF EXISTS; D1 records applied migrations, so this runs once.
ALTER TABLE basemaps DROP COLUMN tile_proxy;
