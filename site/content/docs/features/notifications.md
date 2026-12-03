---
title: Notifications
description: "Get notified on your iPhone, by webhook, or by Pushover when a tracker takes off, lands, or loses signal in flight."
weight: 6
---

# Notifications

Wingbeat can notify you when a tracker:

- **takes off** — velocity crosses above the flight-speed threshold (~20 kt)
- **lands** — velocity drops back below it
- **loses signal in flight** — more than the configured gap-alert threshold
  (default 5 minutes) passes between two updates while airborne. Gap alerts
  repeat roughly once a minute while the silence continues, followed by a
  final "signal restored" notification once updates resume. If the silence
  outlasts the stop threshold (default 60 minutes) — e.g. the tracker was
  switched off just before landing — the flight is treated as ended and a final
  "gap alerts stopped" notification ends the repeats. If the missing updates
  arrive later and continue the same flight, they send "signal restored" rather
  than a new takeoff.

## On your iPhone (recommended)

The easiest way to get notifications is the
[Wingbeat iPhone app](../iphone-app). Each user turns on the notifications
they want, for themselves, in the app's Settings → Push Notifications: takeoff,
landing and signal gap for all trackers or for each tracker, plus alerts
(unassigned flights, maintenance due, maintenance records needed, pilots near a
duty limit). Nothing needs setting up by an Admin, and no other app or account
is needed. See [Push notifications](../iphone-app#push-notifications). An
Android app is on the way.

The app works with instances hosted by Dumm Software LLC. On a self-hosted
instance, use a webhook or Pushover target below.

## Notification targets

Admins can also register notification targets (Settings → Notifications), for
people without the app or to feed other systems. Both target types below share
the same detection pipeline as the app's notifications, and can be freely
mixed. Their messages also carry MapShare and tracker links. The app's
notifications leave those out of the text; when the tracker has a MapShare
page, they have View on Map and Open MapShare actions instead.

### Webhook

A generic JSON POST to any URL. Services that accept a plain JSON POST (e.g.
[ntfy](https://ntfy.sh)) work directly; others need a small relay. Example
body:

```json
{
  "type": "takeoff",
  "tracker_id": 1,
  "tracker_name": "Cessna 206 InReach",
  "time": 1753600000,
  "lat": 57.79,
  "lon": -152.41,
  "title": "Cessna 206 InReach took off",
  "message": "Takeoff detected at 2025-07-27T12:00:00.000Z near 57.790, -152.410."
}
```

`gap`, `gap_resolved` and `gap_timeout` events additionally include `gap_minutes`.

### Pushover

Delivered natively via [Pushover](https://pushover.net)'s API. Setup is two
steps:

1. Register one free application at `pushover.net/apps/build` and paste its
   token into the tenant's shared "Pushover application token" field — this
   one token is shared by every Pushover target on the instance.
2. Add a target for each recipient, using *their own* Pushover user key (from
   their pushover.net dashboard) — not the token.

### Per-target event selection

Each target (webhook or Pushover) can be limited to a subset of events —
takeoff, landing, signal gap — and toggled active/inactive without deleting
it.
