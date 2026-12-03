---
title: iPhone App
description: "Wingbeat for iPhone: live positions, flights, duty log and settings on your phone, with push notifications for takeoffs, landings, signal gaps and alerts."
weight: 10
---

# iPhone App

[Wingbeat for iPhone](https://apps.apple.com/app/id6834605241) is free on the App Store.
It signs in to the same account you use on the web and shows the same data:
live positions, flights, the duty log, maintenance and analytics. It's also the
best way to get [notifications](../notifications): push notifications go straight
to your phone, with no other app or account to set up.

An Android app is on the way.

The app works with instances that Dumm Software LLC hosts. It can't sign in to a
[self-hosted](../../self-hosting/) instance yet.

## Signing in

On the sign-in screen (or Settings → Add Account), choose one of the following:

- **Sign in with Browser:** enter your Wingbeat address, for example
  `yourcompany.wingbeat.dummthings.dev` (or just `yourcompany`). Your Wingbeat
  site opens in Safari. If you're signed in there (or sign in by email, on
  instances that send email: see [Users & Devices](../users-and-devices)), you
  can connect the app to the same account.
- **Scan a Code:** on the web, open Settings → Account and choose **Get link**,
  then scan the QR code it shows with the app. On a phone that's already signed
  in, Settings → Account → **Add Phone** shows the same kind of code.
- **Try the Demo:** a demo company's simulated fleet, with two aircraft always in
  the air. You don't need an account.

The phone then appears in your list of devices (Settings → Account, on the web
or in the app), where you can rename it or sign it out like any other device.

You can be signed in to more than one Wingbeat account, on different instances or
the same one. They're listed at the top of Settings: tap one to switch to it, or
touch and hold it to sign out.

## The tabs

- **Live:** the map with each tracker's position, heading and current or latest
  flight, and the status cards along the top. Besides the web's basemaps, it can
  draw vector basemaps an Admin has added (see
  [Map Tools](../map-tools#basemaps)).
- **Flights:** flights grouped by day, with the same filters as the web. Open a
  flight to see its track, times and assignment, and (with permission) to
  [edit it](../editing-flights). The bell in the header opens alerts:
  unassigned flights, maintenance due, records needed, and pilots near a duty
  limit.
- **Duty:** the [pilot duty log](../pilot-duty-log), with month totals, day
  planning and the PDF export, which the phone builds and shares itself. The
  tab is shown by default to Admins and to users linked to a pilot. A user
  linked to a pilot lands on their own log when the app opens, while the tab
  is shown. Settings → Appearance → Show Duty turns
  the tab on or off for each account. While the tab is hidden, the duty log is
  under Settings → Duty Log.
- **Settings:** your account and devices, this phone's preferences, and the
  instance's pages: aircraft and [maintenance](../maintenance-tracking),
  pilots, trackers, flight export and [analytics](../analytics). Admins also
  get the admin pages, the same as on the web:
  [Admin Settings](../../settings/admin-settings).

Times are always shown in the operator's timezone, whatever the phone's
timezone is, as they are on the web.

## Push notifications

Settings → Push Notifications chooses what this phone is notified about:

- **Takeoff**, **Landing** and **Signal Gap**, for all trackers or for each
  tracker separately. A signal gap notifies you when a tracker in flight stops
  reporting, again when it resumes, and when the alerts stop.
- **Alerts:** an unassigned flight after it lands, maintenance coming due, a
  maintenance record needed, or a pilot near a duty limit. Alerts are checked
  hourly, and you're notified each time one newly appears (a maintenance item
  again when it goes overdue). Alerts already open at the first hourly check after you turn
  this on aren't pushed: the bell in Flights lists them.

Which events you get is set for each phone and each user, so any user can turn
them on for themselves without an Admin. Signal Gap is **Time Sensitive** by
default, so it gets through Focus modes. You can mark Takeoff and Landing
Time Sensitive too, or turn it off for Signal Gap; that choice applies to this
iPhone, for every account signed in on it. Tapping a takeoff,
landing or signal-gap notification shows that tracker on the Live map, and
tapping an alert opens the alerts. Notifications for a tracker with a MapShare
page also have **View on Map** and **Open MapShare** actions.

## On this phone

Some settings are kept on the phone rather than in your account:

- **Appearance:** light, dark or system theme, whether the Duty tab is shown,
  and color adjustments for each raster basemap.
- **Storage:** flights are kept on the phone, so they open quickly and the list
  stays up to date without downloading everything again. **Clear Flight
  Cache** removes them and downloads them again.

## Deleting your account

Settings → Account → **Delete My Account** deletes your user and signs out
all your devices. Flights, duty days and edit history stay with the operator.
