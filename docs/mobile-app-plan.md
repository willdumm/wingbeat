# Plan: Wingbeat mobile app (Expo)

**Status: phases 1 and 4 done.** Phase 1 was released as wingbeat v0.3.0 (2026-11-08), and
phase 4, the API for the app, as v0.4.0 (in production since 2026-11-11; see "Phase 4
progress"). **Phase 5, the app shell, is under way** on `app-shell`: steps 1–9 are done, plus
the native map work after them, and step 10 has its iOS development build (see "Phase 5
progress"). Its Android build and Maestro flows are deferred ("iOS only for now"); steps 11
and 12 (the `demo` tenant, TestFlight) are next. What the app has against the web, feature by
feature, with the native element each uses, is "Feature parity with the web"; the UI rules
are in `docs/mobile-design-principles.md`. The app is built whether or not the beacon probe passes, and Web Push (phase 2)
is deferred while Pushover works (both decided 2026-11-08; see "Phases").
Done in phase 1: the foundation (`packages/core`, the browser bundle as a
Text module, the nonce test, the theme tokens), step 1, `time` (core time with zone
abbreviations, operator days in the flight list, the device-time scan test with its list of
uses still to remove), step 2, `flight-edits` (with `record-limits`), step 3,
`flight-store` (with the API client and the flights and corrections response schemas), and
step 4, `duty` (with the duty reads' response schemas), step 5, `corrections`,
`edit-history` and `filters` (with the client's writes and the Worker's request
validation for the corrections and duty writes), step 6, `live`, `maintenance` and
`alerts` (with the bootstrap, trackers, aircraft and pilots reads' response schemas),
step 7, `regions` (merged with `src/geo.ts`), `accounting` and `analytics`, step 8,
`elevation`, step 9, the settings route group (with operator-time dates in Settings and
the timezone-change warning), and step 10, the regions and named-points route groups. Every
API call the pages make now goes through the core client, and the spec tests call core
directly. The web client still parses responses warn-only; it goes strict in phase 4, once
the v0.3.0 releases have logged no mismatches. All open questions are answered.

## Settled so far

- **Audience:** pilots and dispatchers/owners both. The app opens on the screen that fits the
  signed-in user's role (Decision "The app itself").
- **Order:** web work first (a general refactor of the web app into a typed core), then the
  app, with a beacon probe in parallel. The app is built whether or not the probe passes;
  the probe decides only whether passive matching ships. Web Push in the dashboard is
  deferred: Pushover works, and it's revisited if Pushover stops being good enough. Support
  for self-hosted instances waits until a self-hoster asks. See "Why this shape and this
  order" and "Phases".
- **Pricing:** the app is free with instances Dumm Software hosts. That service is billed
  separately, for setup and infrastructure management, not through the app. Using the app with
  a **self-hosted** instance will be a **one-time $10 in-app purchase per user**, with its
  push notifications going through a push relay run by Dumm Software (Decisions 4 and 6).
  Both are built when the first self-hoster asks. Until then the app pairs only with hosted
  instances, and self-hosted instances keep webhooks and Pushover (and Web Push in the
  dashboard, free, if phase 2 is built).
- **Apple:** ship first from the existing **individual** account to get going quickly. Get a
  D-U-N-S number and convert the account to an organization (Dumm Software LLC) later. The
  existing cud app on the same account moving to the LLC with it is fine.
- **License:** the app is AGPL, in this repo under `apps/mobile`.
- **Beacons:** one per aircraft is acceptable, so passive matching starts with them.
- **Development:** on Linux. EAS Build for native builds, EAS Update for OTA updates, and the
  Mac only when there's no other way (see "Builds without a Mac").

## Goals

1. **Native look.** Use platform UI everywhere it exists (navigation, tabs, sheets, lists,
   menus, pickers, switches) so the app reads as an iOS app on iOS and an Android app on
   Android, not as a web page in a shell. Use the native control rather than imitate it, and
   name each choice's Android counterpart even while only iOS ships: the rules are in
   `docs/mobile-design-principles.md`.
2. **Replace Pushover** with push from the app. Web Push from the dashboard, which works on
   every instance without the app, is deferred while Pushover works (phase 2).
3. **Reuse the web dashboard's logic**, so a rule (duty limits, flight corrections, time
   zones, formatting) lives in one place and both clients agree.
4. **A platform for passive features**, mainly matching pilots and aircraft to tracker
   flights automatically (phone location, Bluetooth iBeacons in aircraft) in the background,
   without the pilot opening the app.

5. **Eventually, everything the web does** (decided 2026-11-11): every flight edit, every
   setting, and the other pages, with as much code shared as possible so a feature is
   maintained once. Logic, validation and request shapes live in core, and only the UI is
   written twice (goal 1). Each feature comes when it can be done well in the app, not all
   in v1: see phase 11.

Not in v1: admin configuration (trackers, users, regions, overlays, tile layers, global
settings) and the flight edits other than assignment. Until phase 11 brings them, the app
can't make them, and it doesn't link to the web for them (decided 2026-11-11: a link would
add a browser session to the Devices list each time a phone signs one in, and land on the
dashboard, not its Settings).

## What exists today

Facts about the current code that shape the plan:

- **Client logic is JavaScript inside TypeScript template strings.** `flightStoreScript()`,
  `pilotDutyRenderScript()`, `flightEditsScript()`, `tzCalendarScript()` and the dashboard /
  analytics `scripts/*.ts` return source text that the pages inline. `tsc` can't see into it,
  and nothing outside a browser page can `import` it. `test/harness.mjs` runs the strings in
  `node:vm` for exactly this reason. **This is the main obstacle to sharing code with a React
  Native app, and the main thing this plan changes on the web side.**
- **Server-side shared code is already real TypeScript**: `src/shared/format.ts` and
  `src/shared/record-limits.ts`, plus `src/geo.ts`, `src/segmentation.ts` and
  `src/notifications.ts` (`eventTitle` / `eventMessage`). These can be shared as they are.
- **Dashboard-only logic depends on page globals.** `computeAlerts()` lives in
  `src/dashboard/scripts/alerts.ts` and reads `flightStore`, `aircraftList`, `pilotList` and
  `trackerList` from the page, plus the maintenance helpers from
  `sharedMaintenanceHelperScripts()` (`aircraft-info.ts`). Moving it to core means passing all
  of those in.
- **Auth is a cookie session.** The middleware in `src/index.ts` reads only the session
  cookie (and the `POLLER_SECRET` bearer for `/api/admin/*`). A page request without a valid
  session **redirects** to `/login`, and an `/api/*` request gets a `401` JSON. Session
  tokens are stored hashed (`0003_session_token_hash.sql`). A session expires after 90 days
  without use (`SESSION_IDLE_SECS`), and use refreshes `last_seen_at` at most hourly. There is
  already a device-link flow (`POST /api/me/device-link`, `/join/:token`, 15-minute TTL) and a
  per-session device list in Settings. Both carry over to the app well.
- **The client scripts call the API with bare `fetch`** (`flight-store.ts`, `pilot-duty.ts`)
  and parse the JSON without checking its shape.
- **Tenants are chosen by hostname** (`CUSTOMER_ROUTING`). An app that serves more than one
  operator must store which instance each account belongs to.
- **`GET /api/bootstrap`** already returns `me`, trackers, aircraft, pilots and overlays in
  one call, which is what an app home screen needs.
- **Notifications** go to admin-managed targets (`webhooks` table, `webhook` or `pushover`
  type), with per-target event subscriptions. Message text is built once, in
  `eventTitle`/`eventMessage`.
- **Maps:** Leaflet with raster XYZ basemaps (Carto via the `/api/tiles` key proxy,
  OpenTopoMap, USGS topo and imagery, Esri), admin-defined raster overlays, and the
  elevation tool already reading Mapterhorn's `planet.pmtiles` DEM with pmtiles.js.
- **Pilots aren't linked to users.** `pilots` and `users` are separate tables with no
  foreign key between them. Passive matching needs one.
- **Duty-log PDF export** compiles Typst in WASM in the browser. That won't run in the
  app's JS engine (Hermes) as is.

## Why this shape and this order

**Sharing code with the web is the right call, and cheap at first.** The server doesn't
send corrected flights or duty totals. Clients apply corrections (`applyFlightEdits()`) and
calculate duty themselves. So an app has three choices for that logic:

- reimplement it, and run two copies of the §135.267 rules that can drift apart;
- have the server compute it, which still means extracting it (the Worker can't import
  template-string code either) while the web keeps its own copy;
- share it.

Sharing is the only one that keeps a single copy.

**Phase 1 is a refactor of the web app in its own right, not app preparation.** Every piece
of non-UI logic in the client script strings moves to typed, tested core modules. That
covers time, flights and corrections, duty, live status, maintenance, alerts, regions,
accounting and analytics (see "What goes in `@wingbeat/core`"). Every API call the web makes
gets a schema checked at both ends, and every time is shown in the operator's timezone. The
dashboard gains resilience from this whether or not the app ships: type checking, normal
imports, tests for compliance logic that has none today (maintenance, alerts), one region
implementation instead of two, and no device-timezone bugs. The app then gets most of
what it needs from core for free. `duty` is the hardest single move. It returns
ready-made warning text that four consumers read (the HTML log, the Typst PDF, the dashboard
alert and the showcase). It reads the clock and the timezone from the page. And it's the
compliance logic, covered by about 100 tests. So it moves after `time` has settled the
timezone handling and after `flight-store`, with its output shape unchanged. It's done in phase 1 rather than
when the app needs it because its risk is the same whenever it's done, it gains the most
from the move, and in phase 1 it can sit on staging with no app release waiting on it.

**The expensive parts are elsewhere,** and the order is built around them:

- **Passive matching** is the only goal that needs a native app. Push and a mobile view can
  be done on the web, and the native look is nice to have. It's also the biggest piece: a
  Swift and Kotlin module, the Mac, "Always" location review, and matching rules that depend
  on how reliably two OSes report beacons. So it's **proven first, cheaply** (the phase 3
  probe), in parallel with the app's other phases. The app is wanted without it too (decided
  2026-11-08), so the probe decides whether phase 8 ships, not whether the app is built.
- **Pushover can be replaced without the app.** Web Push from the dashboard needs no store,
  relay or publisher credentials. Each instance signs with its own VAPID keys, so
  self-hosters get it free too. It lacks iOS Time Sensitive alerts and needs the dashboard
  on the Home Screen. It would get operators off Pushover sooner, but Pushover works, so
  it's deferred (phase 2) and app push (phase 7) replaces Pushover instead.
- **Self-hosted support** (the relay's instance registry, entitlements and the in-app
  purchase) has no user yet, so it waits for one. Building the relay up front was meant to
  avoid re-registering every phone later, but with OTA updates that re-registration takes no
  user action (Decision 4, step 3). Until then hosted instances call Expo directly.

## Decision 1: accounts (Apple, Expo, Google)

The cud-app setup today: Expo owner `wdumm` (a personal Expo account), EAS project
`cud-nutrition`, App Store Connect Apple ID `apps@dummthings.dev`, Apple team
`W4MAPA8GZ7`, bundle ID `com.cudnutrition.app`. Its `eas.json` has Android submit settings
but no Play account exists yet.

### Apple: ship from the individual account now, convert it later

Don't open a second Apple Developer account. Apple charges $99/yr per membership, moving
apps between teams later is a manual "app transfer" per app, and one team can publish any
number of apps.

**Now:** team `W4MAPA8GZ7` is an individual enrollment, so the App Store shows your personal
legal name as the seller. That's fine for TestFlight and a first release. Everything that
matters later survives the conversion: the bundle ID, the App Store record, ratings,
TestFlight testers, the APNs key and the EAS credentials.

**Later (D-U-N-S number received 2026-11-10; Apple's lookup can take a few business days to
up to ~2 weeks to show it):** once Apple's D-U-N-S lookup finds it, ask Apple Developer
Support to **convert the membership from individual to organization**. The team ID, apps,
certificates and App Store Connect records stay, and the seller becomes the LLC for every
app on the team, **cud included**. You need:

- the **D-U-N-S number** for the LLC (free; Apple's lookup tool is faster than going to D&B
  directly);
- the LLC's legal name exactly as D&B lists it;
- a public website on a domain associated with the LLC (dummthings.dev);
- an organization email on that domain (`apps@dummthings.dev` works).

**Agreements, Tax and Banking:** the in-app purchase (Decision 6) needs the Paid Apps
agreement, with tax forms and a bank account. On the individual account those are yours
personally, and after the conversion they have to be redone for the LLC (EIN, LLC bank
account). The self-hosted purchase is only needed once someone self-hosts, so **plan to
launch it after the conversion** and set up the Paid Apps agreement once, as the LLC. Until
then the app is free and only needs the free-apps agreement.

**The free app with your hosted service is allowed.** The app sells nothing for it: the
hosted service is a setup-and-infrastructure contract signed outside the app, and accounts are
invite-only. Keep the app from linking to or mentioning that pricing (App Review guideline
3.1.1 / 3.1.3). The app may show "Ask your operator for an invite".

**Distribution:** a public listing, so self-hosters can find the app and buy the self-hosted
unlock. (Unlisted App Distribution, reachable only by link, would fit the hosted-only case,
but it doesn't fit selling to self-hosters.)

### Expo: create an organization and keep your personal account as its owner

Expo organizations are free. Create one (e.g. `dummsoftware`), make `wdumm` its owner, and
create the Wingbeat EAS project under the org. Optionally transfer `cud-nutrition` to the org
too (project settings → Transfer). A separate Expo login for the LLC isn't needed. Billing
(EAS Build/Update plan) attaches to the account that owns the projects, so if you pay for a
plan, it moves to the org.

The EAS credentials (distribution certificate, APNs key, provisioning profiles) belong to the
Apple team, so the Wingbeat project uses the same team as cud.

### Google Play: an organization account (created 2026-11-16)

The Play Console account is an **organization** account for Dumm Software LLC ($25 one-time
fee; the same D-U-N-S number), with `apps@dummthings.dev` as its contact email. An
organization account has two concrete advantages over a personal one:

- **No mandatory closed test.** Personal accounts created since late 2023 must run a closed
  test with at least 12 testers for 14 days before they can publish to production.
  Organization accounts are exempt.
- **The listing shows the LLC as the developer**, and the account covers Android's developer
  verification requirement for the LLC.

**The app record** (Wingbeat, free, `dev.dummthings.wingbeat`) exists, and a placeholder
build (0.1.0, versionCode 2, from the `production` profile) is on the internal testing
track to claim the package. Play asks for the package name when the app is created, and a
title isn't unique on Play: only the package is. That build hasn't been tested on Android
and isn't rolled out to anyone. Until Android ships, its testers use **EAS internal
distribution** (an APK download link from EAS). iOS ships to the store first.

**`eas submit -p android`** signs in as the Google service account
`eas-submit@wingbeat-play-514905.iam.gserviceaccount.com` (Cloud project
`wingbeat-play-514905`, with the Google Play Android Developer API enabled), which has
release access to the app in Play Console (Users and permissions). Its JSON key is stored
only on EAS (`eas credentials -p android` → production → Google Service Account), so
`eas.json` names no key file. The `production` submit profile sends a draft to the
internal track: until the app has passed its first review, Play's API only accepts draft
releases. Drop `releaseStatus` after that.

**A new key** (to rotate it, or if EAS loses it): the Cloud organization enforces
`iam.disableServiceAccountKeyCreation`, so override it on the project, create the key,
upload it with `eas credentials`, then delete the local copy and the override. `gcloud` is
in the hosting repo's dev shell. The override takes a minute or two to apply, and editing
org policies needs the Organization Policy Administrator role, which an organization admin
doesn't have by default.

```bash
# policy.yaml: name: projects/wingbeat-play-514905/policies/iam.disableServiceAccountKeyCreation
#              spec: { rules: [ { enforce: false } ] }
gcloud org-policies set-policy policy.yaml
gcloud iam service-accounts keys create key.json \
  --iam-account=eas-submit@wingbeat-play-514905.iam.gserviceaccount.com
gcloud org-policies delete iam.disableServiceAccountKeyCreation --project=wingbeat-play-514905
```

Background location (Decision 5) needs a **Permissions declaration** in Play Console with a
video of the feature. Plan time for that review.

### Identifiers (permanent; pick once)

- iOS bundle ID / Android package: **`dev.dummthings.wingbeat`** (decided; dummthings.dev is
  the LLC's domain). It can't be changed after the first store upload.
- URL scheme: `wingbeat://` (for pairing links).
- App name on the stores: "Wingbeat" (check that it's available on both).

### Builds without a Mac

Development happens on Linux. The loop:

- **JS changes (most of the work):** build an iOS **development client** on EAS once,
  install it on an iPhone, and point it at Metro running on Linux (LAN, or `--tunnel`).
  Android: a local dev build on an emulator or a USB device. No rebuild until a native
  dependency, a config plugin or `app.json` native config changes.
- **Native changes:** a new EAS dev build. Expo's free plan has a monthly build quota with
  queueing. Batch native changes, and move to a paid plan if the queue gets in the way.
- **Releases:** EAS Build (production profile) → `eas submit` to TestFlight / Play.
- **Fixes after release:** **EAS Update** channels per build profile (development,
  preview, production), with `runtimeVersion` set to the **`fingerprint`** policy, so an
  update never reaches a binary with different native code. (cud uses `appVersion`, which
  relies on remembering to bump the version after every native change. `fingerprint` hashes
  the native project instead, so it can't be forgotten.) See "Versions and compatibility" for
  how updates are kept OTA-compatible.

**Where the Mac is still needed:** writing and debugging the Swift half of the presence
module (Decision 5). There's no iOS simulator or Xcode debugger on Linux, and the background
beacon/relaunch behavior can only be tested on a real device. Use the Mac for that module and
keep it small. Everything else in the app is JS, plus Expo-maintained modules.

## Decision 2: code sharing (keep the web stack, extract a typed core)

### Options

| | What | Verdict |
|---|---|---|
| A | Rewrite the web dashboard in Expo Web / React (like cud-app) so web and app are one codebase | **No.** The dashboard works well. react-native-web is weak for a dense desktop map dashboard, the map layer would have to be rewritten anyway, and it's a big rewrite for what is mostly UI sharing, and UI is the one thing the "native look" goal says not to share. |
| B | Keep the server-rendered vanilla-JS dashboard. Move its **logic** out of template strings into a typed `@wingbeat/core` package that the web bundles and the app imports | **Yes.** |
| C | Wrap the dashboard in a WebView | Only as an escape hatch for admin screens. It fails goal 1. |

### What goes in `@wingbeat/core`

Phase 1 is a **general refactor of the web app**, not limited to what the app needs: **every
piece of non-UI logic in the client script strings moves to core**, gets types and tests,
and is shared by whichever clients need it (dashboard, analytics, showcase, Worker, app).
What stays a script string is UI: rendering, DOM wiring, Leaflet, forms and the settings
modal.

Core is pure TypeScript with no DOM, no Leaflet, no `localStorage` and no `window` globals.
Its dependencies are passed in: the clock (`now`), the operator's timezone, storage, and
the API client.

**Foundation:**

- `api/`: the API contract as **schemas** (see "The API contract" below), and a small
  `fetch`-based client built from them that takes `{ baseUrl, auth }`. The web passes
  "same-origin cookie" and the app passes a bearer token. In phase 1 it replaces the web's
  bare `fetch` calls (about 70 across `src/shared`, `src/dashboard` and `src/analytics`) and
  `apiWrite()` (`form-modal.ts`), one route group at a time.
- `format`, `geo`, `record-limits`: move from `src/` and `src/shared/` as they are.
  `format` also takes the browser-side helpers in `dashboard/scripts/helpers.ts`
  (`bearingBetween`, `cardinalDir`, `relTime`).
- `time`: the tz-calendar logic now in `tzCalendarScript()`, plus **the one way to show a
  time or a date**, in the operator's timezone and with its abbreviation (see "Times and
  the operator's timezone"). It also absorbs `pilotDutyScript()`'s `fmtLocalTime`, which
  `format.ts`'s `formatLocalDateTime` comment notes is a duplicate.

**Flights and corrections:**

- `flight-edits`: `applyFlightEdits()`, `flightFormTimes()`, `flightTrackedTimes()`.
- `flight-store`: the sync and merge engine (cursors, corrections deltas, effective-flight
  cache), as a `createFlightStore({ storage, client })` factory instead of today's
  singleton, so the app can keep one store per account. The web passes `localStorage`, and
  the app passes `expo-sqlite/kv-store`'s async API (see "Data and sync").
  - The storage interface accepts **sync or async** `getItem`/`setItem`. With sync storage
    the store loads synchronously at creation, as `_fsLoad()` does today. The pages use
    `flightStore` right after the script runs, and an async-only load would change dashboard
    and analytics startup order.
  - The web keeps the **`ft_flights_v2` key and its blob shape exactly**. A changed format
    would make every browser silently download its full history again, or merge into an old
    blob wrongly. If the format ever has to change, bump the key on purpose.
- `corrections`: the request side of the flight editor (`flight-editor.ts`). It builds the
  request for an assignment change or flag change, and `_feFlightRef()`: a correction to a
  tracked flight names it by its *original* start time, not its corrected one. It also holds
  the form's validation rules (a manual flight's arrival must follow its departure; the
  maximum flight length) as a function from field values to an error or a request body.
- `edit-history`: `editConflictText()` and `_editAssignmentChanged()`.
- `filters`: `filterStore.matchesFlight()` and the filter-state normalization in
  `filterStore.load()`. Persisting the state stays on the web side.

**Duty:**

- `duty`: the computational half of `pilotDutyRenderScript()`: `_DUTY_LIMITS`, the dated
  lookups (`dutyDefaultOn`, `dutyEntryOn`, `dutyMethodOn`), the calendar and rest checks,
  `computeDutyData()`, `dutyTotals()`, `dutyDayText()`, `dutySaveConfirmText()`,
  `dutyRemarksText()`, `dutyExportPresets()` and `dutyRangeLabel()`. The HTML rendering, the
  Typst source builder and PDF export, and the page controller stay on the web side.
  - **Moved, not restructured.** The output shape and the warning strings stay exactly as
    they are, so `renderDutyLog()`, `_buildTypstSource()`, `alerts.ts` and the showcase don't
    change. Turning the warnings into structured codes, if it's ever wanted, is a separate
    change.
  - What it reads from the page today becomes parameters: the clock (`Date.now()` in
    `computeDutyData()`, passed in as `now`), the timezone (`_DUTY_TZ` from
    `APP_SETTINGS`, passed in the same way `time` takes it), and `flightRemarks()` (imported
    from core's `flight-edits`).

**Live status, maintenance and alerts:**

- `live`: the rules behind the Live view and status cards. That's the live position from a
  tracker's newest raw point (`buildLiveDataByTracker()`), "in progress" (the tracker's
  latest flight, at or above `FLIGHT_THRESHOLD_KMH`; `_isFlightInProgress()`), GPS freshness
  (today a bare `240` in `aircraft-cards.ts`, which becomes a named constant), and the
  adaptive poll schedule (`adaptiveLivePoll()`'s next expected fix). Also the
  same-tracked-flight test in `refresh.ts` (`_sameTrackedFlight()`).
- `maintenance`: `sharedMaintenanceHelperScripts()` (`aircraft-info.ts`): flight hours,
  estimated Hobbs and tach (`_estimatedMeter`), calendar due dates and
  `_maintenanceStatus()`. This is maintenance compliance logic with no tests today. It gets
  them as it moves.
- `alerts`: `computeAlerts()` and `_sortAlerts()`, with the effective flights, aircraft,
  pilot and tracker lists and `now` passed in instead of read from page globals. The alert
  rows stay HTML on the web side.

**Analytics and geometry:**

- `regions`: `haversineKm`, `pointInPolygon`, `computeCentroid`, `findRegion` and
  `findHomeBase` from `analytics/scripts/region.ts`, **merged with `src/geo.ts`**. The Worker
  (`geo.ts`, `geocoding.ts`, `segmentation.ts`) and the analytics page then use one
  implementation, so a flight's region can't differ between server and client.
- `accounting`: `computeWeightedEndpoints`, `computeRegionHours`, `computeRegionStops` and
  `computeMonthlyAccounting` (`accounting.ts`); since phase 11 also the page's tables
  (`accountingOverall`, `accountingMonths`, `accountingRegionRows` and their labels).
- `analytics`: the data half of the stream graph (`sgResolveInterval`, `sgGenerateBuckets`,
  `sgComputeData`) and of the map layers (`interpolateRoutePoints`, the endpoint weighting
  in `buildEndpointHeatLayer`). The SVG paths and Leaflet layers stay on the web side.
- `elevation` (lowest priority): the pure parts of `elevation.ts`, which are the tile and
  pixel math, Terrarium decoding and the color ramp.

**Shared with the app later, not used by the web:**

- `notifications`: `eventTitle` / `eventMessage`, so the in-app history and the push text
  match.
- `basemaps`: the basemap and overlay catalog (Decision 3).

**Not moved:** the regions editor's topology code (`regions-editor.ts`), which is admin-only
and tangled with its Leaflet editing; the settings modal; and the render chunks the
showcase calls (`aircraft-cards.ts`, `track-render.ts`, the flight list, …), which are UI.
Those render chunks call core for anything they compute.

### How the web consumes it (step by step)

1. Make the repo npm workspaces, with the Worker at the root and **only `packages/core`** as
   a workspace. `apps/mobile` is **not** a root workspace. It has its own `package.json` and
   lockfile and depends on core by path (`"@wingbeat/core": "file:../../packages/core"`, with
   Metro's `watchFolders` pointed at `packages/core`). A root `npm ci` installs every
   workspace, so if the app were one, Workers Builds, the hosting deploy and the nix shell
   would all download Expo and React Native, and a broken RN dependency could block a Worker
   deploy. Decide this before `apps/mobile` exists.
2. Add a build step: esbuild bundles a small browser entry (`src/client/core-entry.ts`) to
   an IIFE that assigns the core functions to the same global names the inline scripts use
   now (`applyFlightEdits`, `flightStore`, …). The Worker imports it as a **Wrangler Text
   module**, serves it at a content-hashed path (`/core-bundle.<hash>.js`), and pages load it
   with a `<script nonce src>`. It was inlined until review finding 11.
   - Not a Workers static asset. A missing Text module fails `wrangler deploy` at build time,
     while a missing static asset deploys fine and 404s in every browser. The tag needs the
     nonce either way: the CSP's `script-src` has no `'self'` (`buildCsp()` in
     `src/index.ts`), and its `'strict-dynamic'` makes CSP3 browsers ignore host allowlists.
   - `test/worker-security-headers.test.mjs` checks that the dashboard and analytics pages
     load the core bundle in a script carrying the response's nonce, and that the route
     serves it signed out with the long cache.
   - The bundle has to exist before Wrangler runs, so make the esbuild step Wrangler's
     `[build] command` in `wrangler.example.toml`, **and** in the hosting repo's generated
     `wrangler.toml` (`writeWranglerToml` in wingbeat-hosting), in the same change. Then
     `wrangler dev`, `wrangler deploy`, Workers Builds, `deploy.mjs` and the manual
     `git archive` deploy all build it the same way. `docs:showcase` and `test/harness.mjs`
     run the same esbuild step themselves.
3. Move **one script string at a time, one deploy each**: delete the string's logic, make the
   page call the global from the bundle, and keep its tests passing. The tests then import the
   TypeScript directly. Keep one `node:vm` smoke test of the shipped bundle so the test of
   what the browser actually runs isn't lost. Each move goes to staging first (see "Rollout
   and risk to the web dashboard") before prod.
4. Move in this order, one deploy per step:
   1. `time`, with the operator-timezone display and the device-time scan test (see "Times
      and the operator's timezone");
   2. `flight-edits`;
   3. `flight-store`, which switches from bare `fetch` to the core API client;
   4. `duty`;
   5. `corrections`, `edit-history` and `filters`;
   6. `live`, `maintenance` and `alerts`;
   7. `regions` (merged with `src/geo.ts`, the one step that also changes the Worker),
      `accounting` and `analytics`;
   8. `elevation`, if it's still worth it.

   Each step brings its device-timezone fixes from the table in "Times and the operator's
   timezone", and tests for code that had none (`maintenance`, `alerts`, `live`, `filters`,
   `regions`, `accounting`, `analytics`). The API schemas and client move route group by
   route group alongside (see "The API contract"). The render chunks the showcase calls stay
   where they are, and `docs:showcase --check` runs on every step.

### Phase 1 progress and conventions

Done on the `core-foundation` branch, one commit per step: the foundation, step 1
(`time`), step 2 (`flight-edits`), step 3 (`flight-store`), step 4 (`duty`), step 5
(`corrections`, `edit-history`, `filters`), step 6 (`live`, `maintenance`, `alerts`),
step 7 (`regions`, `accounting`, `analytics`) and step 8 (`elevation`). All of them are
on staging (step 8 since 2026-11-03), and the branch is pushed, rebased onto v0.2.4. None of
it is on prod yet.
How it's built, for the steps that follow:

- **Core modules** live in `packages/core/src/<name>.ts`, each listed in `exports` in
  `packages/core/package.json`. They take what they used to read from the page as
  parameters (`time` takes `tz` first).
- **Browser glue** is `src/client/core-entry.ts`: it `Object.assign`s each function to
  `globalThis` under its old global name, binding page state (`window.APP_SETTINGS.timezone`)
  at call time. A moved script string is deleted, and its callers stay the same.
- **The bundle**: `scripts/build-core.mjs` writes `build/core-bundle.txt` (gitignored).
  `src/shared/core-bundle.ts` imports it (`coreBundleScript(nonce)` for the pages' script
  tag, `coreBundle` for the Worker's route and the showcase). Tests, `docs:showcase` and the harness build it in
  memory with `coreBundlePlugin()`, not from disk.
- **Tests**: core modules are tested directly through `test/core.mjs` (`importCore('time')`);
  `test/harness.mjs` runs the shipped bundle before the script strings, so the existing
  engine tests double as the bundle's smoke test. Add new globals to its `EXPORTS`.
- **Device time**: `test/device-time.test.mjs` has an exact per-file `KNOWN` count of the
  remaining `new Date(` / `toLocaleDateString` / `toLocaleTimeString` uses. Each step lowers
  or removes its files' entries.
- **Display**: `fmtTzTime()` ("14:05 AKDT", 24-hour) for times in lists, cards, popups and
  alerts; `tzLongDateLabel()` for day headings. The flight list now groups by operator day.
- **What stays a script string** is the HTML built from core's results: `flight-edits`
  kept the chips, `flightEditedMark()` and `flightRemarksHtml()` in
  `src/shared/flight-edits.ts`, and core's `flightEntrySummary()`, `flightOriginalText()`
  and `flightFormTimes()` take `tz` like `time`. Constants the scripts read
  (`FLIGHT_EDIT_FIELD_NAMES`, `FLIGHT_MAX_SECS`, …) are globals from the bundle too.
- **Modules the Worker shares** move whole and are imported as `@wingbeat/core/<name>`
  from `src/` (`record-limits` moved with `flight-edits`, which needs `MAX_FLIGHT_SECS`).
- **API client and schemas** (from step 3): `packages/core/src/api/client.ts`
  (`createApiClient({ baseUrl, auth, mismatch })`, `auth` either the same-origin cookie or a
  bearer token; `mismatch` `'strict'` throws `ApiShapeError`, `'warn'` logs
  `[wingbeat api] unexpected response` and returns the data anyway; a non-2xx is
  `ApiHttpError`). Each route group's response schemas go in `packages/core/src/api/<group>.ts`
  (`zod/mini`, unknown keys allowed). The web's client in `core-entry.ts` is warn-only. Each
  schema gets a response-shape test in `test/worker-sql.test.mjs` in the same change.
- **Stores are factories**: `createFlightStore({ storage, client, flightThresholdKmh,
  watchExternalChanges })` takes sync or async storage; `core-entry.ts` creates the page's
  `flightStore` from `localStorage` and the `storage` event. `snapshot()` returns its state
  for tests.
- **Dependencies**: zod is in `dependencies` of both the root (the Worker's tests and, later,
  its validators) and `packages/core`. It made the browser bundle 58.8 KB unminified (9.8 KB
  before), so `build-core.mjs` now minifies it: 26.8 KB, inlined in each page (39.0 KB with
  `duty`).
- **Writes** (from step 5) go through the client's `write(method, path, body, schema)`,
  which replaced `apiWrite()`: a refusal is an `ApiHttpError` with the server's `error` as
  its message, and a 409's `conflict` on it, which `runFormAction()` and
  `showEditConflict()` already read. Each write is a small function in `api/<group>.ts`
  (`saveFlightCorrection`, `putDutyDays`, …), bound as a page global of the same name, with
  its response schema there too. The bodies are core's (`corrections.ts`'s
  `flightSaveRequest()`, `flightFlagsRequest()`, …) or the forms' own (the duty forms).
- **Request validation** (from step 5): the Worker's write routes take
  `valid('json' | 'query', schema)` (`src/index.ts`, "Request validation":
  `@hono/zod-validator` with `z.safeParseAsync`, since `zod/mini` schemas have no methods,
  and zod's English messages). A mismatch is a 400 `{ error: '<field>: <message>' }`; a body
  that isn't JSON is a 400 `{ error }` too (`app.onError`). Request schemas are
  `z.object` (unknown keys stripped) with each field's type only, and the handlers keep
  their own checks of what values mean, with their messages. They live in
  `api/<group>-requests.ts` (shared pieces in `api/requests.ts`), not in `api/<group>.ts`:
  zod's `.check()` calls keep them from being tree-shaken, and the browser only needs their
  types. Covered so far: the corrections and duty writes. The reads moved so far take only
  `tracker`, `since` and `pilot`, which their handlers already parse (a bad `since` reads
  as 0, a bad `pilot` is a 400), and `active` (aircraft and pilots: `1` or anything
  else), so a query schema would change nothing a client sees.
- **Worker tests of what the web sends**: `test/worker-sql.test.mjs` ("the requests the web
  sends") sends each write through core's own client (strict, over `adminFetch` from
  `test/worker.mjs`) with the bodies core or the forms build, so a request schema can't
  refuse what the pages send and every write's response is checked against its schema.
- **Step 5's browser check** drove the flight form (a manual flight's edit, a tracked
  flight's correction with its pilot change, a flight added across midnight, the form's own
  validation, an edit conflict, Revert to tracker), the bulk actions, the duty writes, the
  "Last changed by …" line and the filter store on a local Worker with the browser in
  Europe/Berlin; all as before. The bundle is 45.7 KB minified (39.0 KB at step 4).
- **Clock-reading logic takes `now`** (Unix seconds) after `tz`: `computeDutyData(tz, now,
  …)`, `currentDutyMonth(tz, now)`. `core-entry.ts` binds both, so the page globals keep
  their old signatures; `test/core-duty.test.mjs` checks core never reads `Date.now()`.
- **Moved logic keeps its spec tests where they were** while it moves, so a step's diff
  doesn't rewrite its own spec. Porting them to `importCore()` came after the steps (see
  "Spec tests off the harness" below). Until then the duty suites (duty-limits, rest-days,
  totals, dated-defaults, dst, day-form, duty-export) ran through the shipped bundle's
  globals, unchanged; the core test (`core-duty.test.mjs`) covers what's new: the
  parameters, and the same results as the page's globals. Step 4 checked the staging
  duty log (rendered HTML, computed model, PDF Typst source for every month, a quarter and
  12 months) and the alerts against step 3's at a pinned clock: identical (staging had
  no alerts at the time, so those matched as empty).
- **Page reads** go through small core functions over the page's client (`getDutyLog`,
  `getDutyMethods` in `api/duty.ts`), bound as globals (`fetchDutyLog`,
  `fetchDutyMethods`); a non-2xx throws `ApiHttpError`, which the callers already catch.
- **Step 6** (`live`, `maintenance`, `alerts`): the flight threshold is bound in
  `core-entry.ts` (`SPEED_THRESHOLD_KMH`), like `tz` and `now`, so the page's
  `FLIGHT_THRESHOLD_KMH` is gone: `isInFlight(d)`, `isFlightInProgress()`,
  `nextLivePoll()` and `isGpsFresh()` (`GPS_FRESH_SECS`, the old bare `240`) are globals.
  Where a page function reads page state (`trackerList`, `aircraftList`, …) it stays as a
  one-line wrapper with its old name over a differently named global
  (`buildLiveDataByTracker()` → `trackerLiveData()`, `computeAlerts()` →
  `computeAlertsFor({ flights, aircraft, pilots, trackers })`), since a page function may
  not shadow the global it calls. Globals the showcase calls keep their old names
  (`_estimatedMeter`, `_maintenanceStatus`, `_flightHours`); `sharedMaintenanceHelperScripts()`
  is gone. The device-time uses in `aircraft-info.ts`, `alerts.ts`, `hover.ts` and
  `point-picker.ts` are gone: a calendar item's due date is the end of an operator month,
  the Hobbs/tach "Reading taken at" input and the schedule's date inputs are read and
  filled in the operator's timezone (`tzLocalToEpoch`, `unixToTzDateStr`), the unassigned
  flight alert says "23:30 AKST", and track points show `fmtTzPointTime()`
  ("Jul 15, 22:05:09 AKDT").
- **List reads** (step 6): `fetchBootstrap()`, `fetchTrackers()`, `fetchAircraft()` and
  `fetchPilots()` (`api/bootstrap.ts`, `api/trackers.ts`, `api/aircraft.ts`,
  `api/pilots.ts`; `active`/`deleted` are SQLite's 0/1). The pages read the three lists
  with `Promise.allSettled`, so one that fails keeps its old value, as before. Their
  writes (in the settings modal) move with the settings route group.
- **Step 6's browser check** compared alerts, every maintenance item's status, the
  aircraft info sections' HTML, each tracker's live data, the in-progress flights, the
  status cards and the next poll's delay before and after, on a local Worker seeded with
  maintenance schedules, unassigned flights, a pilot near a duty limit and a flight in
  progress, at a pinned clock: identical in an Anchorage browser but for the new time and
  date formats, and a Berlin browser now gets the same results (before, an annual done on
  the evening of Oct 31 AKDT was due a month later in Berlin, and an unassigned flight at
  23:30 AKST was listed on the next day). It also saved a Hobbs reading and schedule dates
  from a Berlin browser: stored as operator time. Staging had no alerts or maintenance
  items, so they matched as empty. The bundle is 55.6 KB minified (45.7 KB at step 5).
- **Step 7** (`regions`, `accounting`, `analytics`): `src/geo.ts` is gone; the Worker
  (`segmentation.ts`, `geocoding.ts`, `poller.ts`, `index.ts`), the showcase's sample data
  and `core-entry.ts` import `haversineKm`, `haversineMiles` and `SPEED_THRESHOLD_KMH`
  from `@wingbeat/core/regions`, which also has the page's region logic. The regions are a
  parameter (`Regions`, the `/api/regions` GeoJSON or null), so the analytics page keeps
  `REGIONS` and `loadRegions()` (the regions route group moves with settings) and wraps
  the core globals it needs under their old names: `homeBaseNames()` →
  `homeBaseNamesIn(REGIONS)`, `computeRegionHours()`/`computeRegionStops()`/
  `computeMonthlyAccounting()` → `…In(REGIONS, flights)`, `sgComputeData()` →
  `sgComputeDataIn(REGIONS, …)`, and `buildEndpointHeatLayer()` takes its points from
  `endpointHeatPointsIn(REGIONS, flights, mode)`. `findRegion()`, `findHomeBase()` and
  `computeWeightedEndpoints()` had no callers left on the page, so they're core-only.
  `sgResolveInterval`, `sgGenerateBuckets` (tz bound), `interpolateRoutePoints`,
  `haversineKm`, `pointInPolygon`, `computeCentroid`, `isHomeBaseRegion`,
  `regionDisplayName`, `UNKNOWN_LOCATION` and `OTHER_REGION` are globals under their own
  names. The stream graph's buckets are operator days, weeks (from Monday) and months, with
  fixed English labels ("Oct 26" for a month, "Nov 2" for a day or week), and the
  accounting table's months are `tzLongMonthLabel()` ("October 2026"); `streamgraph.ts`
  and `accounting.ts` have no device-time uses left. Tests: `core-regions`,
  `core-accounting` and `core-analytics` (shared regions in `test/regions-fixture.mjs`).
- **Step 7's browser check** snapshotted the analytics page's region lookups, region hours
  and stops, monthly accounting, accounting table and totals HTML, the stream graph's
  buckets, data and SVG for every interval and mode, the route points and the endpoint
  heat, on the page's flights and on 400 synthetic flights over the sample regions, before
  and after, locally (Anchorage and Berlin browsers) and on staging: identical but for the
  stream graph, whose buckets now start at the operator's midnight (before: UTC, so an
  evening flight counted toward the next day) with each region's total over all buckets
  unchanged. The bundle is 59.4 KB minified (55.6 KB at step 6).
- **Step 8** (`elevation`): `packages/core/src/elevation.ts` has the DEM constants
  (`DEM_TILE_SIZE`, which `src/shared/elevation.ts` imports for its canvas sizes,
  `DEM_MAX_ZOOM`, the water mask), `demZoomFor`, `latLngToTilePixel`,
  `decodeTerrarium` (RGBA to meters), `demSubTile` (a map tile's z12 parent and
  sub-rectangle), `elevationColorFor` (the ramp) and `paintElevationTint` (the tint's
  pixel loop into an RGBA buffer), all globals under those names. The page keeps the
  pmtiles.js fetch and cache, the canvases, the Leaflet layer and the panel; the app can
  reuse the same functions for a MapLibre custom layer or the cursor readout. Test:
  `core-elevation`. Its browser check hashed every tint tile's pixels at z9, z12 and z14
  and after a range change, `elevationAt()` at four points and three zooms against the
  real DEM, and the readouts after a map click, before and after, on a local Worker
  and on staging: identical. The bundle is 60.7 KB minified.
- **Step 9** (the settings route group): every route the settings modal calls but the
  regions export and import, plus the setup guide's settings, users, invites and webhooks
  reads and its PATCH, the aircraft info panel's save, `/api/tile-metadata`, the
  analytics page's `/api/overlays` and `/api/me/ping`, go through the core client. New API
  modules `me`, `users`, `overlays` (`TileOverlay` moved there; bootstrap re-exports
  it), `settings` and `webhooks`, and writes in `trackers`, `aircraft` and `pilots`, each
  group's request schemas in its `-requests.ts`. The Worker validates every write in these
  groups with `valid('json', …)` and keeps its checks of what values mean
  (`validBasemapDefaults` went, the schema covers it). Two schemas stay loose on purpose:
  `PilotUpdateRequest` keeps `default_duty_start`/`_end` as `unknown`, so the handler's
  "use the duty routes" message still fires, and `SettingsRequest` is a `z.record`, so an
  unknown key still reaches "Unknown setting key". `ApiHttpError` has `serverError` (the
  server's `{ error }`, now read for failed reads too); the page's writes `alert()`
  `err.serverError ?? <the old fallback>` on an HTTP error and stay silent on a network
  error, as before. `packages/core/src/settings/` has `importWindows` and
  `importDefaultFrom` (the tracker history import, in operator days; `tracker-import.ts`) and
  `timezoneChangeWarning` (`general.ts`); `time.ts` has `fmtTzDate` ("Nov 3, 2026") and
  `fmtTzDateTime` ("Nov 3, 2026, 14:05 AKST"), which Settings now uses for last seen,
  invite expiry, webhook last triggered and the feed test, so core's Settings logic is off
  the device-time scan's `KNOWN`. **The timezone warning:** a new admin route,
  `GET /api/settings/duty-records`, counts duty days and default duties; Global Settings'
  Save, when the timezone differs from the loaded one, fetches the counts and `confirm()`s
  the warning (dismiss: nothing is saved). Tests: `core-settings`, a
  `fmtTzDate`/`fmtTzDateTime` case in `core-time`, and in `worker-sql` the settings
  modal's requests through the strict client and the settings writes' request validation.
  Its browser check drove the settings modal on a local Worker (pilots, aircraft and the
  info rename, trackers, overlays, invites, devices, Global Settings with a timezone change
  dismissed then accepted, webhooks, with refused writes), before and after: the same
  dialogs, lists and final tables, but for the dates (operator day and zone, e.g. "Nov 8,
  2026" for "11/8/2026") and the new timezone confirms, with no `[wingbeat api]` warnings;
  a Berlin browser gave the same output as an Anchorage one. Found, not fixed:
  `POST /api/trackers/:id/apply-assignment` reports `flights: 2` for one flight, since
  D1's `meta.changes` counts the edit_history trigger's row too (the web ignores the
  count). The bundle is 67.5 KB minified.
- **Step 10** (the regions and named-points route groups): `api/regions.ts` and
  `api/named-points.ts` (GeoJSON FeatureCollection responses; a region's geometry is
  checked only as `{ type, coordinates: [...] }`, since an import can bring a
  MultiPolygon), with `regions-requests.ts` (`RegionRequest`, and
  `FeatureCollectionImportRequest`, which both imports use) and
  `named-points-requests.ts`. The globals are `fetchRegions`, `createRegion`,
  `updateRegion`, `deleteRegion`, `importRegions` and the same five for named points.
  The callers are the region and named-points editors, Settings' export and import of both,
  the setup guide (`_sgFetchJson` is gone), the analytics page's `loadRegions()` and the
  flight editor's `_feLoadNamedPoints()`. Each keeps its old messages and its handling of a
  refused request against a network error. The region editor still ignores a refused
  delete. Export now writes `JSON.stringify` of the parsed list, byte for byte the server's
  text. Import parses the file first, so a file that isn't JSON fails as "Import failed."
  without a request. The Worker validates all six writes with `valid('json', …)` and keeps
  its own checks ("name is required", "lat and lon are required", "Nothing to update",
  "Expected a GeoJSON FeatureCollection"). A named point's PUT without `max_km` still keeps
  its radius. Tests: two new describes in `worker-sql`, for the requests through the strict
  client and for request validation. The browser check drove both imports (and a file
  that isn't JSON), both exports, the setup guide, the region editor (rename, save as new,
  delete, a refused delete, a refused save), the named-points editor (rename, add, delete,
  refused save and delete), the flight editor's point list and the analytics page's
  regions, on a local Worker, before and after. Everything was identical but the
  non-JSON import's 400, which is no longer sent. The bundle is 70.6 KB minified. **The
  duty PDF "fetch"** in `pilot-duty.ts` turned out to be the Typst compiler, its wasm and
  the fonts from jsDelivr, cached with the Cache API. It isn't an API route, so it stays a
  bare `fetch`. The app will build its PDF its own way. The only other bare `fetch` left
  is Settings' `POST /logout`, a page route.
- **Spec tests off the harness** (after step 10): duty-limits, rest-days, totals,
  dated-defaults, dst, day-form, edit-conflict, flight-store-sync, duty-export's presets and
  the core half of flight-edits call core through `importCore()`, with `tz` first and then
  `now`, as `core-entry.ts` binds them. The fixture builders moved out of the harness to
  `test/duty-fixtures.mjs`, which takes the timezone and the clock (`fixtures({ now })`) and
  builds months with core's `computeDutyData`; `TZ` and `plain()` moved to `test/core.mjs`.
  flight-store-sync builds the store as `core-entry.ts` does (a Map for localStorage, the
  warn-only client over the test's fetch, the storage event). The harness keeps the PDF
  builder (`_buildTypstSource`, fed core's months), flight-edits' chips, its two
  page-binding checks and dst's time-globals checks, plus each `core-*` test's page-binding
  check. `EXPORTS` lists only those, and `loadEngine()` lost its `fetch` and `dispatch`.
  Names and counts are unchanged: 552 tests pass. Test-only, with `src/` untouched, so no
  browser check or staging deploy.
- **Review fixes** (the first review of the branch, kept in PR #7's description; one commit each):
  - Finding 4: `apply-assignment` counts the union of its flight UPDATEs' `RETURNING id`,
    not `meta.changes` (which counts the edit_history trigger's rows too). The page doesn't
    show the count, so no browser check.
  - Finding 3: `tzDayStartUnix` / `tzDayEndUnix` build on `tzLocalToEpoch` (start is local
    midnight, or the end of the gap where DST starts at midnight; end is the next day's
    start less one). The time tests sweep 2026 in nine zones. Anchorage's bounds and stream
    graph buckets are unchanged on staging, from 2025 through 2027; the showcase only took
    the new bundle.
  - Finding 9: the Worker's edit-conflict refs use core's `flightCorrectionKey`. No change
    in what it does, and no browser check.
  - Finding 12: one `assertShape` in `test/worker-sql.test.mjs`, and a test that a partial
    `PUT /api/flights/assignment` leaves the other field alone. Test-only, so no browser
    check or deploy.
  - Finding 8: `CLAUDE.md` says where the tokens' values are now, that every route group
    validates, and has the core conventions most often missed. Docs-only.
  - Finding 6: `test/device-time.test.mjs` scans `packages/core/src` for anything that reads
    the device's clock or timezone (and tests the scan itself), and its client scan covers
    `Intl.DateTimeFormat(` too. Core was already clean, and the per-module clock stubs stay.
    Test-only, so no browser check or deploy.
  - Finding 7: `test/page-globals.test.mjs` takes the real pages from the Worker and checks
    that everything `core-entry.ts` assigns is defined by the bundle, and that each
    identifier the page scripts use undeclared (found with TypeScript's checker) is a
    bundle, browser or vendored global. The 16 globals no page calls are gone
    (`tzDayEndUnix`, `tzAbbrev`, `FLIGHT_EDIT_FIELDS`, `FLIGHT_CONFIRM_SECS`,
    `FLIGHT_MAX_SECS`, `flightTrackedTimes`, `_DUTY_LIMITS`, `dutyTotals`, `GPS_FRESH_SECS`,
    `trackedStart`, `pointInPolygon`, `computeCentroid`, `UNKNOWN_LOCATION`,
    `elevationColorFor`, `flightCorrectionKey`, `mergeFlightCorrections`); they stay
    exported from core. Both pages load on staging with no errors.
  - Finding 10: the flight store repairs every field of its cached copy (a missing list
    gives up its cursors), a `refresh()` waits for an async storage's load, and flight
    records are dropped if another tab's copy moved the tracker's cursor meanwhile, as
    corrections already were. Both pages load on staging with no errors.
  - Finding 5: the API client has a per-request timeout (`timeoutMs`, default 120 s, body
    included), raising `ApiTimeoutError`; it races the abort, so a fetch that ignores its
    signal can't hang a caller either. A hung fetch fails its refresh and the queued one
    runs. Both pages load on staging with no errors.
  - Finding 2: an `/api/*` request without a session is a 401 JSON saying to sign in again
    (pages still redirect to `/login`). The client raises `ApiNetworkError` for a failed
    fetch and `ApiShapeError` for a 200 that isn't JSON, and the page handlers show
    `apiErrorMessage(err, fallback)`, a new page global, so no failure is silent.
  - Finding 11: the Worker serves the bundle at `/core-bundle.<hash>.js` (`public,
    max-age=31536000, immutable`, ahead of tenant routing and auth), and pages load it with
    a nonced `<script src>`. Still a Text module, so a missing bundle still fails the
    deploy, which is why Workers static assets were passed over: no CSP or hosting config
    change. The showcase still inlines it.
- **Second review fixes** (PR #7):
  - Saving a new timezone in Global Settings updates the page's `APP_SETTINGS`, so core's
    page globals use it without a reload, as `core-entry.ts` intended. If the settings
    didn't load, Save refuses instead of skipping the duty-log warning
    (`test/settings-save.test.mjs`, on a stub DOM).
  - The bundle's URL hash is 64 bits of SHA-256, computed by `build-core.mjs`
    (`build/core-bundle-hash.txt`) rather than a 32-bit hash at Worker load: a collision
    would pin browsers to old code for the year the URL is cached.
  - CI builds the bundle and runs `npm test`, reversing the first review's won't-fix on
    finding 1. `wrangler dev` also rebuilds on changes to `packages/core/package.json` and
    `scripts/`.
- **Hosting**: the `[build]` command is also in `wingbeat-hosting`'s
  `wrangler.template.toml` (skipped for tags without `scripts/build-core.mjs`), pushed
  2026-11-03.

**Released** as wingbeat v0.3.0 (PR #7, 2026-11-08): deployed to staging, where both pages
load signed in with no page errors, response-shape warnings or failed requests, then to
production. No migrations. Left over from phase 1:

- Watch production for `[wingbeat api] unexpected response` warnings. The web client goes
  strict in phase 4, once they've stayed quiet.
- Issue #8: the JSON routes the pages don't call (`/api/analytics/*`, `/api/refresh`,
  `/api/flights`, `/api/flights/:id/points`) have no response schemas. Remove or give them
  schemas before the client goes strict.

### Times and the operator's timezone

**The rule: every time and date is shown in the operator's timezone (the tenant's
`timezone` setting), whatever the viewer's device is set to, and says which zone it is.**

**Storage stays as it is.** It's already right:

- **Instants are Unix epoch seconds, so UTC**: `points.garmin_time`, `flights.start_time` /
  `end_time`, `flight_corrections`, `sessions`, `edit_history`, the maintenance
  `*_recorded_at`, and the rest. A timezone change, or daylight saving, changes nothing
  stored.
- **Duty records are local on purpose**: `duty_days.date` and its `duty_start` /
  `duty_end` (`HH:MM`), `pilot_default_duty` and `duty_method_history.effective_date` are
  dates and wall-clock times in the tenant timezone. A duty day is a local calendar day
  under §135.267, and a default duty of 08:00–17:00 has to stay 08:00 local across a DST
  change. A stored UTC instant would move it by an hour twice a year. DST itself is handled
  by the IANA zone (e.g. `America/Anchorage` gives AKDT in summer and AKST in winter), so it
  needs no change in stored data either.
- **The one risk is changing the `timezone` setting** once there are duty records. Their
  dates and times are then read in the new zone (an 08:00 duty start becomes 08:00 in the
  new zone), and flights near midnight move to a different local day. So Settings warns
  before saving a new timezone when any duty records exist, and says what will change. If
  an operator ever really moves, make the setting effective-dated like
  `duty_method_history`. Until then the warning is enough.

**Display:**

- **Times carry the zone abbreviation**, per instant: "14:05 AKDT" in July and "14:05 AKST"
  in January (`Intl.DateTimeFormat` with `timeZone` and `timeZoneName: 'short'`). Zones
  without a common abbreviation in the formatting locale show an offset ("GMT+2") instead.
- **Tables say it once**, in the header or caption, instead of in every cell. Examples are
  the duty log and its PDF ("Times in AKDT", or "AKST/AKDT" for a month that spans a DST
  change), the flight editor's list and the accounting table. Lists, cards, popups,
  tooltips and alerts put it after each time.
- **Days are operator days.** Flight-list grouping, date labels, the date filter, alerts,
  maintenance calendar due dates, analytics buckets and accounting months all use the
  operator's calendar. Date and time **inputs** are read in the operator's timezone too
  (`tzLocalToEpoch`), not the browser's.
- All of it goes through core's `time`. Nothing else formats or splits a date.

**What uses the device's timezone today** (fixed in phase 1, as each piece moves):

| Where | What | Effect |
|---|---|---|
| `dashboard/scripts/helpers.ts` (`dayKey`, `fmtDay`, `fmtTime`) | Flight-list day grouping and times | A flight near midnight is listed under one day and filtered out by the same day in the date filter, which uses operator days |
| `dashboard/scripts/alerts.ts` | Unassigned-flight date and time | Device time, no zone shown |
| `dashboard/scripts/hover.ts`, `point-picker.ts` | Track point time tooltips | Device time |
| `shared/aircraft-info.ts` (`_calendarDueDate`, `_acFormatDate`, `_acLocalDatetimeNow`, `_acDateToTs`, `_acTsToDateInput`) | Maintenance due dates and the Hobbs/tach "recorded at" inputs | **A recorded-at time typed in is stored as the device's local time**, and a calendar inspection's due date depends on who's looking |
| `analytics/scripts/streamgraph.ts` (`sgGenerateBuckets`) | Day, week and month buckets | UTC, so an evening flight counts toward the next day |
| `analytics/scripts/accounting.ts` (`monthLabel`, now core's `accountingMonthLabel`) | Month label | Device locale only. The bucketing already uses operator months |
| `shared/settings.ts` | Device last seen, invite expiry, webhook last triggered, feed test's latest point | Device time, no zone shown |

**Keep it fixed:** a test (in `npm test`, `test/device-time.test.mjs`) scans the client
script sources outside core and fails if it finds `new Date(`, `toLocaleDateString` or
`toLocaleTimeString` beyond its list of known uses, which shrinks to nothing by the end of
phase 1. Client code
gets the time from `Date.now()` and formats it only through core's `time`, so a new
device-time display can't slip back in. Number formatting (`toLocaleString()` on a count)
is still allowed.

### The API contract: schemas in core

The contract is **schema-first**: each route **the web or the app calls** has request and
response schemas in `@wingbeat/core/api`, written with Zod (`zod/mini` in the browser
bundle, to keep it small). Phase 1 covers every route the web pages call. Phase 4 adds the
app-only ones (pairing, push devices, presence). Everything else is derived from them:

- **Types**: `z.infer` gives the TypeScript types to the Worker, the web and the app, so
  nothing is written twice.
- **The Worker** validates request bodies and queries with the same schemas
  (`@hono/zod-validator`), so a malformed request from an old or buggy client gets a `400`
  with a clear error instead of reaching SQL. Schemas strip unknown keys rather than reject
  them, and query schemas coerce strings, so a request the web sends today never gets a `400`
  because validation arrived. Before turning validation on for a route, the worker tests
  cover the requests the web page actually sends to it.
- **The client** (one implementation, used by both the web bundle and the app) parses each
  response with its schema. A shape it doesn't expect surfaces as one typed error at the
  boundary ("this instance's API doesn't match the app"), not as an `undefined` deep inside a
  render. Response schemas allow unknown keys, so an instance may add fields without breaking
  older clients.
  - **On the web, start in warn-only mode.** Today the pages accept any JSON. With strict
    parsing, one wrong `nullable` in a schema would stop the dashboard syncing. So for each
    route group the web client starts by logging a mismatch to the console and using the data
    anyway. It switches to strict after a release with no mismatches. The app is strict from
    the start.
- **Tests**: `test/worker-sql.test.mjs` checks that each route's real response, from the
  real Worker and a fresh D1, parses with its response schema. That catches a handler drifting
  from its declared type, which plain TypeScript annotations can't. **A route's response-shape
  test lands in the same change as its schema**: phase 1 for every route the web calls,
  phase 4 for the app-only routes.
- **Order in phase 1:** route groups move alongside the core modules that call them:
  flights and corrections with `flight-store`, duty days and defaults with `duty`, and
  bootstrap, trackers, aircraft and pilots with `live`. Then settings, users, devices,
  webhooks, regions, named points and overlays. The admin routes behind `POLLER_SECRET` are
  out of scope.

**Why not Hono RPC (`hc<typeof app>`):** it infers types from the Worker's route code, so
core would depend on the Worker instead of the other way round, and the vanilla-JS web pages
couldn't use those types at all. It checks only at compile time, while the risk here is at
run time: an app build and an instance on different versions (see "Versions and
compatibility"). It also needs `src/index.ts` restructured into chained sub-routers, and it
type-checks slowly on large apps. The schemas give the same end-to-end types plus run-time
checks, and Hono still does the routing and validation.

This pays off before the app exists. Every API call the dashboard makes is checked at both
ends, its logic gets type checking and normal imports, and the template-string harness
shrinks to what's still a script string (the PDF builder, the chips) and a bundle smoke test. Nothing about the dashboard's
look, its no-framework approach or its deploy changes.

### What isn't shared

- **UI and styles.** The app uses native components. The design system is shared as
  **tokens**: export the values in `theme.ts` as a typed object in core (colors, radii,
  type scale, motion), keep `themeVars()` generating CSS from that object, and have the app
  read the same object. The two clients then get their accent and status colors from one
  source, while each platform keeps its own control shapes.
- **Leaflet code.** The app uses MapLibre Native (Decision 3).
- **Typst PDF export.** In v1 the app's "Export PDF" opens the web export in an in-app
  browser session (`expo-web-browser`) for that device's session. Later, if wanted, the
  Worker could render the PDF itself.

## Decision 3: maps (MapLibre in the app now; PMTiles for what you host)

There are two separate decisions here:

1. **Renderer.** There is no Leaflet for React Native, so the app uses
   **MapLibre Native** (`@maplibre/maplibre-react-native`, which has an Expo config plugin)
   from day one. That part is settled by the platform.
2. **Tile format and hosting.** PMTiles is a way to host tiles (one file in R2 or behind a
   Worker, read with range requests). It matters for basemaps **you** serve. Third-party XYZ
   basemaps keep working as they are.

### Recommendation

- **App:** MapLibre with a style built from the shared basemap catalog. Raster XYZ sources
  (USGS, OpenTopoMap, Esri, Carto through the existing `/api/tiles` proxy, and admin
  overlays) work in MapLibre unchanged, so the app has basemap parity with the web from the
  start. Recent MapLibre Native releases also read `pmtiles://` sources directly. Check the
  RN wrapper's version at implementation time.
- **Use Mapterhorn's DEM as a MapLibre `raster-dem` source** (Terrarium encoding) for
  hillshade and, optionally, 3D terrain. It's the same archive the elevation tool already
  reads.
- **Offline maps need basemaps you're allowed to download in bulk.** MapLibre's offline
  manager can download a region of any source, but OpenTopoMap's and Esri's terms don't
  allow bulk downloading, and OSM's tile servers don't either. So offline is where PMTiles
  becomes necessary. Host your own archives in R2:
  - a Protomaps vector basemap (OSM data, ODbL; a regional extract is small);
  - USGS topo and imagery, which are public domain, as raster PMTiles for the regions
    operators fly;
  - **FAA VFR sectionals**, also public domain and published every 56 days, as raster
    PMTiles. This is probably the most useful offline layer for pilots, and a feature the web
    doesn't have yet.

  The app then downloads a region or a whole extract file for offline use.
- **Web:** moved to MapLibre GL JS (decided 2026-11-23, `docs/web-maplibre-plan.md`). Before that:
  don't migrate yet. Leaflet can already show raster PMTiles (pmtiles.js has a
  Leaflet raster layer), so new self-hosted basemaps can reach the web without moving it to
  MapLibre. Move the web to MapLibre GL JS later, only if vector styles, 3D terrain or
  shared style JSON make it worth it. The shared basemap catalog in core keeps the two
  renderers configured from the same data in the meantime.

So yes, do it in the app first, but what the app gets first is MapLibre, and PMTiles comes
second, when you start hosting offline-capable basemaps. The web can follow either step
whenever it's worth it.

## Decision 4: push notifications (Web Push first, app push for hosted instances, relay later)

Push comes in three steps. Each one is useful alone, and none of them waits on the next:

1. **Web Push in the dashboard** (phase 2, **deferred** 2026-11-08: Pushover works). It
   would replace Pushover before the app exists, for every instance including self-hosted
   ones, with no store, relay or publisher credentials. Build it if Pushover stops being
   good enough, or for self-hosters who want push without the app.
2. **App push for hosted instances** (phase 7). The instances you host call Expo's push
   service directly.
3. **The push relay** (phase 9, when the first self-hoster asks). Self-hosted instances can't
   hold the publisher's Expo credentials, so their app push goes through a relay you run.

### Subscriptions and devices (shared by all three)

Subscriptions are per signed-in device (session), so two devices signed in to one account can
be notified of different things:

- `push_session_subscriptions`: `session_id` (FK → sessions, `ON DELETE CASCADE`),
  `tracker_id` (NULL = all), `event` (`takeoff`, `landing`, `gap`, `alerts`). Unlike
  `webhooks`, any user, viewers included, subscribes themselves in Settings. Admins don't
  manage them. A new device starts with none; a phone paired again without signing out takes
  over its older session's when it registers its token, if that session is still registered with
  the same token (a reinstall's new token, or a token Expo reported gone, starts with none).
- `push_devices`: `id`, `session_id` (FK → sessions, `ON DELETE CASCADE`, so signing out a
  device in Settings also stops its pushes), `kind` (`web` or `expo`), `endpoint` (the Web
  Push endpoint URL, or the Expo push token), `p256dh` and `auth` (Web Push only),
  `created_at`, `last_ok_at`, `last_error`. Phase 9 adds `relay_device_id`.
- Whichever push phase comes first adds both tables in one migration (the next free number):
  phase 7 now that phase 2 is deferred, with `kind = 'expo'` only until Web Push exists.
  Phase 4's migration adds `sessions.app_version` (see "Versions and compatibility").
  Neither table has `edit_history` triggers.
- **Done 2026-11-15 (phase 7, step 1):** `migrations/0006_push.sql` adds both tables, and
  `push_tickets` (Expo's ticket per send, for the receipt check). A subscription's `event` is
  also `alerts` (the alerts feed, `tracker_id` NULL). Routes: `POST /api/me/push-devices`
  (one token per session; a new one replaces it), `GET`/`PUT /api/me/push-subscriptions` (the
  whole set), in `@wingbeat/core/api/push` and compat level 1.
- **Per device 2026-11-25:** subscriptions were per user (`push_subscriptions`) until
  `migrations/0011_push_session_subscriptions.sql`, which gives each app session its user's.
  The routes and responses are unchanged, so it needs no new compat level. The old table is
  kept for the previous Worker, until migration 0012 dropped it (so after 0012, never roll the
  Worker back below v0.10.0). Run the migration before deploying
  the Worker, and deploy straight after it: without the table, the new Worker's registration,
  subscription and alert-send calls fail, and what the old one saves after the migration isn't
  carried over.
- `dispatchNotifications()` gains a delivery path for `push_session_subscriptions` next to the
  `webhooks` targets. It reuses `eventTitle`/`eventMessage`, and `subscriptionKey()` already
  maps `gap_resolved`/`gap_timeout` onto `gap`. Today the function returns early when there
  are no active webhooks, so the push path has to come before that return, not after it.
- **Push sends are isolated from the others:** each send has a short timeout, they all run
  independently of the webhook and Pushover sends (`Promise.allSettled`, inside `waitUntil`),
  and failures are recorded on the device row. A slow or failing push service must never
  delay or drop a webhook or Pushover message, or fail the poll.
- A push service's "gone" answer deletes the device: `404`/`410` for Web Push,
  `DeviceNotRegistered` for Expo.

### Step 1: Web Push in the dashboard (phase 2)

- **VAPID keys per instance.** The first time anyone enables notifications, the Worker
  generates an ECDSA P-256 key pair and stores it in `settings` (the private key isn't shown
  in the UI). There's nothing to configure, and self-hosted instances get Web Push free.
- **Sending:** VAPID (RFC 8292) and `aes128gcm` payload encryption (RFC 8291) with WebCrypto
  in the Worker. That's either a few hundred lines in `src/`, or a library that runs on
  Workers without Node's `crypto`. Choose at implementation time, and test it against the
  RFC 8291 test vector.
- **Service worker** at `/sw.js`, served by the Worker so its scope covers every page
  (`worker-src 'self'` already allows it). It has two handlers: `push` shows the
  notification, and `notificationclick` focuses or opens the dashboard on the tracker or flight
  named in the payload's `data`. A payload `type` the worker doesn't know opens the dashboard
  home.
- **Web app manifest** (`/manifest.webmanifest`, `display: standalone`, icons from
  `brand.ts`). iOS only allows Web Push for a site added to the Home Screen (iOS 16.4+). When
  Settings is opened in iOS Safari outside a Home Screen app, it explains how to add the site
  instead of offering the switch.
- **Settings → Notifications** (every user): "Notify me on this device", plus per-tracker and
  per-event subscriptions. Ask for permission **from that click**: Safari only allows it in
  response to a user gesture, and every browser shows its prompt only once. Build the controls
  from the shared `toggle.ts` / `segmented-control.ts` primitives.
- **Limits compared with the app:** no iOS Time Sensitive level (gap alerts don't get
  through Focus), no action buttons on iOS, and pilots have to add the dashboard to their
  Home Screen. The app (step 2) removes these, but Web Push is enough to retire Pushover.

### Step 2: app push for hosted instances (phase 7)

Expo's push service delivers through APNs and FCM v1 using the credentials stored in the EAS
project. Turn on **enhanced push security** for the project, so sending requires an Expo
access token. Without it, anyone holding a device's push token can send to it.

- The Expo access token is a Worker secret (`EXPO_ACCESS_TOKEN`) in the hosting repo's
  config, set **only on instances you host**. It belongs to the app's publisher, so a
  self-hosted Worker never has it, and gets app push only once the relay exists.
- The app registers its Expo push token with its instance (`POST /api/me/push-devices`,
  `kind = 'expo'`). The instance stores it, which is acceptable here: with enhanced security
  the token is useless without the access token, and you run both sides.
- Receipts: the instance keeps the ticket IDs from each send and checks them with Expo on the
  next cron run, deleting devices that come back `DeviceNotRegistered`.
- Users subscribe in the app (per tracker, per event; `GET`/`PUT /api/me/push-subscriptions`).
  With phase 2 deferred, this is the first subscriptions UI; if Web Push comes later, its
  Settings → Notifications is the same controls in web form.
- **Done 2026-11-15 (phase 7, step 2):** `src/app-push.ts`. `dispatchNotifications()` runs
  the webhooks and the app push side by side (`Promise.allSettled`), so neither can hold up
  the other. A push's body is `eventMessage` without the links; `data` is
  `{ type, tracker_id, host }` (the events carry no flight id; `host` picks the account), and the gap types are Time
  Sensitive. Tickets go to `push_tickets`; each cron tick checks those over 15 minutes old
  and drops ones with no receipt after a day. The token reaches the code as
  `Tenant.expoAccessToken`. Tests: `test/worker-push.test.mjs` (Expo mocked through
  Miniflare's `outboundService`, the tick through `scheduled()`).

### Native details

- **Android channels** per event type (Takeoff/Landing, Signal gap), so users control sound
  and importance in system settings. **Done 2026-11-17:** `PUSH_CHANNELS` in core's
  `api/push-requests.ts` (`flights`, `signal-gaps`, `alerts`; `pushChannel()` maps a
  subscription to its channel); every push names its `channelId`, and the app creates the
  three at launch (`initPush`, "Takeoffs and Landings" high, "Signal Gaps" max, "Alerts"
  default). JavaScript only, so it shipped with build 7's fingerprint.
- **iOS Time Sensitive** interruption level (entitlement, build 6), so they get through Focus
  modes. Which tracker events (takeoff, landing, gap) are Time Sensitive is the phone's
  choice, in Settings → Push Notifications ("Time Sensitive"), gap alone by default (decided
  2026-11-15). The sender sets the level, so the Worker has to know: the app keeps the choice
  locally and sends it as `time_sensitive` with each account's push registration
  (`POST /api/me/push-devices`, stored on `push_devices`, migration 0007; left out, the
  stored choice stays, and a device that never said gets gap). A change registers again with
  every signed-in account. Alerts are never Time Sensitive.
- **Notification categories with actions**, e.g. on a gap alert "Open MapShare" and "View on
  map". **Done 2026-11-17:** a tracker event whose tracker has a MapShare page carries
  `categoryId: 'tracker'` (`TRACKER_PUSH_CATEGORY`) and `mapshare_url` in its `data`; the
  app registers the category at launch with View on Map (the tap's route) and Open MapShare
  (opens the page, `pushMapShareUrl` taking https only). Alerts have no category.
- Tapping a notification deep-links to the tracker or flight (`wingbeat://flight/123`).
  Each push's `data` carries a `type`, the same types as Web Push. An app that doesn't know
  the type opens to its home screen instead of following a link it can't handle, and
  published deep-link paths stay valid in later versions.
- **Ask for notification permission at the point of use**, when the user turns on their
  first subscription, not at first launch. iOS shows its prompt only once, so explain it
  first, and send a user who declined to system settings.
- **Later: iOS Live Activity and Android ongoing notification** for a flight in progress
  (tail, time aloft, last position, gap state), updated by push at each poll. Live Activity
  pushes go to APNs directly (Expo's push service doesn't send ActivityKit updates), so the
  APNs key goes wherever the Expo access token is held: the hosted instances' secrets, or the
  relay once it exists. Worth it, but after v1.

### Alert notifications

The alerts feed (unassigned flights, maintenance due, records needed, pilots near a duty
limit) notifies the users subscribed to `alerts` when an alert first appears, not as a
digest: core's `computeAlerts` already flags maintenance before it's due and duty at 90% of
a limit, so an alert appearing is the advance warning.

- **Done 2026-11-15 (phase 7):** `src/alert-push.ts`. Once an hour, on the hour's cron tick
  (`ALERT_CHECK_MINUTES`, 60 since 2026-11-17, when the user found every fifth minute more
  than needed; from the tick's scheduled time, so no stored timestamp) and only
  with `EXPO_ACCESS_TOKEN`, `checkAlerts()` builds the page's `AlertLists` from D1 (the
  effective flights of active trackers and the manual ones through `applyFlightEdits`, as the
  flight store's `getAll()`, and the bootstrap's aircraft, pilots and trackers), runs
  `computeAlerts`, and pushes each alert whose key isn't in `alerts_seen` (migration 0006).
  Title from core's `alertTitle`, body `alertText`'s line and detail, `data:
  { type: 'alert', host }` (the app opens the alerts screen).
- Keys: an unassigned flight's is its tracker and tracked start (it survives the poller
  rewriting the flight under a new id); maintenance's is tail, item and status (due soon,
  then overdue, notifies twice); records needed, tail and meter; duty, pilot and window.
- `alerts_seen` holds the keys present at the last check. An alert that goes (a pilot
  assigned, an item signed off) drops its key, so it notifies again if it comes back. It's
  kept only while someone is subscribed to `alerts`: with no subscriber the check clears it
  and reads nothing else, and the first check with one records the alerts present (and a
  `baseline` row) without pushing. So subscribing, or adding the Expo token, doesn't replay
  the alerts already present (the alerts screen lists them).
- An unassigned flight still in the air (its tracker's `poll_state` is `in_flight`) waits
  until it lands: its pilot is usually set after the flight.
- A failed send isn't retried (the key is recorded first), as with tracker events.
- Tests: `test/worker-alert-push.test.mjs` runs one fixture through the flight store and the
  bootstrap, as the dashboard computes alerts, and through the cron, and checks the pushes
  are those alerts; then once-per-alert, an alert coming back, the five-minute check and the
  in-flight wait.
- On staging (2026-11-15, the cron every minute and `EXPO_ACCESS_TOKEN` set): a landing
  push reached the user's phone, and its receipt came back ok. Alert and gap pushes haven't
  been seen on a device yet: the feed had no alerts when the token was set.

### Step 3, later: the push relay for self-hosted instances (phase 9)

Built when the first self-hoster asks for the app, together with the in-app purchase
(Decision 6). Until then the app pairs only with hosted instances (see "Auth and pairing").

All instances, hosted ones included, then send through a **push relay**: a small Worker run by
Dumm Software (`push.wingbeat.…`, its own repo directory and deploy). Moving hosted instances
onto it too means one delivery path and one place holding the token. Moving them costs no
user action: the update that ships the relay client (an OTA update, no store release) makes
the app register its Expo token with the relay on its next launch and hand the resulting
`relay_device_id` to its instance, which replaces the stored token with it. Once every
active device has moved over, `EXPO_ACCESS_TOKEN` is removed from the hosted instances.

**What the relay does:**

- **Instance registry:** each instance has an `instance_id`, its hostname and a secret.
  Instances you host are marked `hosted` (free). Every instance registers the same way,
  **self-serve from web Settings** (admin only): "Enable app push" →
  1. the instance calls the relay's `POST /instances` with its hostname;
  2. the relay replies with a one-time challenge, the instance serves it at
     `https://<host>/.well-known/wingbeat-relay`, and the relay fetches it from there. This
     proves the instance controls that hostname, so nobody can register someone else's;
  3. the relay returns `instance_id` and the secret, which the instance stores in D1
     (`settings`, not shown in the UI), so there's no `wrangler secret put` step.

  Re-running it rotates the secret. Hosted instances are pre-marked `hosted` by hostname
  before they register. The app never registers instances.
- **Device registration:** the app registers its Expo push token **with the relay**, for a
  given instance, and gets back an opaque `relay_device_id`, which it gives to the instance.
  The instance never sees the Expo token, so a leaked self-hosted database can't be used to
  send pushes outside the relay.
- **Send:** `POST /send` with `{ instance_id, relay_device_ids, title, body, data,
  category, interruption }`, signed with the instance secret. The relay checks that each
  device belongs to that instance and **is entitled to it** (hosted instance, or a valid
  purchase for this self-hosted instance; Decision 6), rate-limits per instance, then calls
  Expo.
- **Receipts:** the relay checks Expo push receipts, drops devices that come back
  `DeviceNotRegistered`, and reports dead `relay_device_id`s back on the next send response
  so the instance can delete them.
- **State:** a D1 database of its own (instances, devices, entitlements). It has no flight
  data. The payload passes through and isn't stored.

The Wingbeat Worker knows the relay's URL (a constant, overridable by a `PUSH_RELAY_URL`
var for staging) and its own `instance_id` and secret from `settings`. An instance that
hasn't enabled app push simply has no app push (Web Push and webhooks still work).

### Retiring Pushover

App push replaces it (phase 7), or Web Push (phase 2) if that's built first. Keep the
`pushover` target type working through a transition period. Once the operators you host
have moved to the app (or Web Push), hide it from new targets, then remove it in a later
release. Generic webhooks stay for integrations.

## Decision 5: passive matching (the background platform)

Goal: a flight on tracker T gets its pilot and aircraft without anyone opening the app. The
phone reports what it observed. **The Worker decides**, using the assignment path that
already exists.

### Iteration 1: the data-collection test (decided 2026-12-04; replaces the probe below)

The probe below was written before the app existed. Decided with the user on 2026-12-04:

- **Collect and look first, rules later.** Iteration 1 records and uploads what the phone
  observes, with **no matcher**. The matching rules (the ones below are a draft) are chosen
  after looking at real data. A concern to check against the data: the draft treats losing
  the aircraft's signal in flight as evidence (rule 2), but a pilot can't leave the aircraft
  between takeoff and landing, so airplane mode or a bag could clear a correct assignment.
- **Only beacons are fixed to aircraft.** Battery beacons (fully configurable) stay in their
  aircraft. Trackers may move between pilots and aircraft, so the general case is "neither
  fixed": the beacon puts the phone in an aircraft, location puts the phone with a tracker.
  **Location is half the evidence**, not a cross-check.
- **iOS only**, the user's own iPhone, against **seahawkair staging**
  (`seahawkair.staging.wingbeat.dummthings.dev`). The beacons go in the user's car and house,
  entered as stand-in aircraft on staging. The test is about how detection, relaunch,
  location and upload behave, not about matching real flights.
- **On a branch** (`presence-probe`), so production OTAs to the App Store build keep going
  from main: the native module, "Always" strings and background modes stay out of main's
  store builds. Installed with the `preview` EAS profile (ad hoc, preview channel); the EAS
  build needs the user's OK.
- **The new CoreLocation APIs** (the user's call): `CLMonitor` with
  `BeaconIdentityCondition`, not `CLBeaconRegion` monitoring (soft-deprecated since iOS 17;
  forum reports of CLMonitor beacon failures date from iOS 17.0–17.4). The monitor is
  reopened by name at launch from native code (an Expo app-delegate subscriber), so the event
  that relaunched the app is delivered; each record's last state is the "already in range"
  check. Location is `CLLocationUpdate.liveUpdates` with `CLBackgroundActivitySession`, in
  Swift (not `expo-location`), started on a beacon wake, running while in range of any
  beacon or moving fast, stopping ~15 minutes after out of range and still; one fix kept per
  minute. The module needs iOS 17+ (the app's floor is 16.4: hide the page below 17).
- **Test-only diagnostics are in:** signal strength (RSSI) from brief ranging on each wake
  (the old ranging call; CLMonitor has none), Bluetooth on/off via CoreBluetooth (adds the
  Bluetooth permission prompt), launch reason (user or background relaunch), authorization
  changes, battery level on each event, and upload delay (`t` vs `received_at`).
- **Beacon settings:** fleet UUID `e60148f5-4500-475d-a19a-8e46a25506f3`, major `1`, minors
  `1`, `2`, … per aircraft, 100 ms advertising interval, about −8 dBm transmit power. The
  test beacons (DX-Smart, in the user's car and house, 2026-12-04) broadcast iBeacon plus
  DX-Smart DeviceInfo at 400 ms; the first is at −13.5 dBm with RSSI@1m still the factory
  −66, to be calibrated from `beacon_range` RSSI at 1 m at that power. DX-Smart beacons ship
  with Apple's AirLocate sample UUID (`E2C56DB5-DFFB-48D2-B060-D0F5A71096E0`): the fleet UUID
  must be written to the iBeacon frame, or CLMonitor never matches it.

What iteration 1 builds:

- **Server (on the branch, deployed to staging; harmless on main later, nothing reads it):**
  migration `0013_presence.sql` with `aircraft.beacon_minor` (unique where not null) and
  `presence_events` (as under "Schema", plus `rssi`, `battery`, `detail` JSON for the
  diagnostics); `beacon_uuid` / `beacon_major` settings (add to `ALLOWED_KEYS` and the checks
  in PATCH /api/settings); `GET /api/presence/config` (any signed-in user: UUID, major, and
  minor → tail), `POST /api/presence/events` (the batch with `as_of`, `INSERT OR IGNORE` on
  `(user_id, client_event_id)`, minor → tail at insert), and an admin export
  `GET /api/presence/events?from&to` (JSON, so the analysis needs no D1 access). Schemas in
  `packages/core/src/api/presence.ts` / `presence-requests.ts`, response-shape tests in
  `test/worker-sql.test.mjs`. Beacon minor on the Aircraft settings page and UUID/major in
  General, web and app.
- **App:** `apps/mobile/modules/wingbeat-presence` (Swift) as above, writing every event to
  its own on-disk queue first; JS drains and uploads it whenever it runs. Settings → This
  Device → a test page: the auto-log switch (asks for Always location there), status
  (permission, conditions registered, queue size, last upload), and the event log.
  `app.config.ts` gets the purpose strings from "Policy and privacy", the `location` background
  mode, and `NSBluetoothAlwaysUsageDescription`.
- **Then:** a per-drive/flight timeline page from the export (beacon in/out of range,
  location fixes, upload delays, battery), and the rules are chosen from it.

Status (2026-12-04, on `presence-probe`): the server half is on seahawkair staging (migrations
0013 and 0014 applied to both staging D1s). The app half is built: TestFlight 1.1.1 (13), on
the `testflight` profile (channel `preview`) rather than ad hoc, was the module's first compile
and needed no fixes. Event kinds beyond the plan's: `beacon_state` (a condition's other
states), `beacon_range` (RSSI from the ranging on each wake), `location_start`/`location_stop`,
`bluetooth`, `launch` and `authorization`. Only the batch that empties the phone's queue
carries `as_of` (taken before the first batch, clamped to the server's clock), stored as a
`kind = 'as_of'` row. A batch is one `INSERT … SELECT … FROM json_each(?)`; migration 0014 adds
the indexes for `presence_events`' `ON DELETE SET NULL` columns. The export pages (5000 events,
an `after` cursor). The server's 400 names the event it refuses (`events.<i>.…`): the app
drops that one (its ID and the reason go in the last-upload status) and resends the rest, but
drops nothing for a 400 that names no event, refuses every event of a batch, or more than 10
of them. It waits 30 s (doubling to 15 min) after a failed upload. The server takes at most
20,000 events per user per day. Nothing prunes `presence_events`, and nothing needs to yet
(the user, 2026-12-04).

Build 13 crashed at every launch once the test was switched on: CLMonitor's init aborts the
app on a monitor name that isn't letters and digits ("wingbeat-presence"), and on reopening a
name another instance still holds. TestFlight 1.1.1 (14) names it `WingbeatPresence` and
never reopens it. The first detection came at 15:00 PST: `beacon_enter` for N77KZ, then
`location_start`, a 4.4 m fix and a ranging at −63 dBm about 0.7 m away, each uploaded within a
second. For the analysis: a beacon event's `t` is CLMonitor's `event.date`, the time of the
condition's last real change, not of delivery. CLMonitor re-sends an unchanged state (two
`beacon_exit` events from `unsatisfied` to `unsatisfied` at 15:00:10 carried t = 13:41:16, when
the condition was added), so use `detail.delivered` for when the phone heard it. The `launch`
reason reads "background" even for launches the user opened, since `applicationState` is
still `.background` in `didFinishLaunching` (to fix in the next native change).

Next on `presence-probe` (as of 2026-12-05; the branch never merges, and production, OTA, tags
and reviewers need asking):

1. Collect data: the user carries the phone with build 14 between the car and house beacons.
   Give the second beacon's stand-in aircraft minor `2` on staging, and calibrate RSSI@1m
   from `beacon_range` at 1 m at the beacon's power (−13.5 dBm on the first).
2. The per-trip timeline page from the admin export (beacon in/out, location fixes, upload
   delays, battery), timing beacon events by `detail.delivered`; then choose the matching
   rules from it.
3. In the next native change: the `launch` reason from the scene's state (or the launch
   options alone) instead of `applicationState`, so user launches read "user". It needs a new
   build.

### Before building it: the beacon probe (phase 3)

Superseded by "Iteration 1" above; kept for its go criteria and analysis ideas.

Everything below assumes that iOS and Android report per-aircraft beacon enters and exits
reliably enough, in the background, with the phone in a pocket or bag and the app not opened.
That's the one assumption the plan can't check on paper. So it's tested before phase 8, with
no server change, while the app's other phases go ahead:

- **Build:** the real presence module (`apps/mobile/modules/wingbeat-presence`, as under
  "Native module"), so the code carries over to phase 8, inside a minimal `apps/mobile` with
  one debug screen. The screen has the beacon UUID, major and a minor → tail table entered by
  hand, the auto-log switch with its permission prompts, the event log, and "Export"
  (JSON through the share sheet). Location fixes use `expo-location` as planned. Installed
  through EAS internal distribution (iOS ad hoc, Android APK), so there's no store review. The
  Swift half needs the Mac.
- **Hardware and people:** iBeacons in two or three aircraft that park near each other at
  one operator you host, and two or three pilots, at least one on iPhone and one on Android,
  for two to three weeks of normal flying. The phones record every signal under "Signals the
  phone sends" into the local queue, and upload nothing.
- **Analysis:** a script takes the exported logs and the instance's flights for the same
  period, and runs rules 1 and 2 (see "The matching rule") for every flight a probe pilot
  flew, against the real assignment. Write the rules as **pure functions in
  `packages/core`**, so the script and the phase 8 matcher share them, and keep the logs
  (with tails and times only) as the matcher's **test fixtures**. The script also reports
  exit delays per platform, how often iOS relaunched the app after it was terminated, how
  long Android's scans stalled, and how long each flight took to become decidable.
- **Go criteria (proposed):** of the flights where the phone was monitoring, rule 1 picks the
  right aircraft for at least 90%, and **never the wrong one**. Rule 2 never fires against a
  correct assignment. The pilots don't notice a battery cost. Rule 3 (location) is checked
  the same way if any probe tracker has no fixed side.
- **No-go:** skip phase 8; the app ships without passive matching (see "Phases"). If only
  one platform passes, decide whether passive matching on that platform alone is worth
  phase 8.

### How assignment works today (and stays)

- A tracker can have a fixed `assigned_aircraft` and/or `assigned_pilot`, set by an admin in
  Settings (`PUT /api/trackers/:id`).
- The poller stamps every point with the tracker's current values when it stores the point
  (`poller.ts`).
- Segmentation gives each flight the first non-null aircraft and pilot of its points
  (`segmentation.ts`).
- Admins correct a flight with `PUT /api/flights/assignment`. Its `assignmentStatements()`
  updates the flight row **and restamps the flight's points** (through `point_flights`), in a
  `recordedBatch`, so `edit_history` records it.

Restamping the points is what makes an assignment last. Segmentation rebuilds flights from
points (it rewrites the in-progress flight on every poll, and `resegment()` rebuilds them
all), so a change made only to the `flights` row would be lost. The matcher uses the same
`assignmentStatements()`, so its assignments restamp points the same way, are recorded in
the history, and can be undone like any edit.

### What the matcher fills in, derived from the tracker

There's no mode setting. The admin's fixed fields say which side is known:

| `assigned_pilot` | `assigned_aircraft` | The matcher finds | Evidence it needs |
|---|---|---|---|
| set | NULL | the aircraft (a pilot's personal tracker) | beacons only |
| NULL | set | the pilot (a tracker fixed in an aircraft) | beacons only |
| NULL | NULL | both (a tracker that moves around) | beacons plus the phone's location, or beacons alone when elimination leaves one answer |
| set | set | nothing (fully fixed, as today) | none |

Beacons say which aircraft a pilot's phone was in. When the tracker fixes one side, that's
the whole answer: the fixed side identifies the flight's pilot or aircraft, and the beacon
evidence for that pilot or aircraft gives the other. When the tracker fixes neither side,
beacons still say "P was in A", but not that A is the aircraft tracker T was in. Linking the
pair to T takes the phone's location near T's points, or elimination (see "The matching
rule").

An operator who uses `assigned_pilot` today as a pilot that changes day to day has to clear
it to get auto-assignment for that tracker. Say so in the Settings help text next to the
fields.

### Assignments stick: the tracker's current pilot and aircraft

Once the matcher assigns a flight, the assignment **carries over to that tracker's later
flights until evidence says otherwise**. It's stored separately from the admin's fixed
fields, in two new columns, `trackers.current_pilot` and `trackers.current_aircraft`. If the
matcher wrote into `assigned_*`, the tracker would look fixed, and the matcher would stop
checking it.

- The poller stamps points with `COALESCE(assigned_pilot, current_pilot)` (and the same for
  the aircraft). The next flight is therefore assigned from its first point, with no
  evidence needed, through the existing stamp-and-segment path. While `current_*` is NULL
  (always, until the matcher writes), stamping is unchanged. A poller test checks exactly
  that, so this part can ship before the matcher does.
- The matcher sets `current_*` whenever it assigns a flight, and clears it when evidence
  contradicts it (below).
- Settings shows the current values next to the fixed ones ("Currently: Pat, auto, since
  May 3"), with a button to clear them. An admin's correction to a single flight doesn't
  change `current_*`, the same way it doesn't change the tracker's fixed fields today.
- `trackers` has no `edit_history` triggers, so these are plain `ADD COLUMN`s.

Known risk: a pilot without the app (or with the switch off) who flies a tracker after
someone else inherits that person's name until an admin corrects it. That's the same as a
fixed `assigned_pilot` today.

### Signals the phone sends

Only individual, timestamped events. The phone doesn't interpret them:

1. **Beacon enter / exit, per aircraft.** One iBeacon per aircraft: the operator's UUID and
   major value are in `settings`, and each aircraft has its own minor. The phone sends
   `{ kind: 'beacon_enter' | 'beacon_exit', t, minor }`, one event per aircraft, so walking
   past three parked aircraft and taxiing out in one of them gives three enters and then two
   exits.
   - iOS: **one monitored `CLBeaconRegion` per aircraft** (UUID + major + minor, with the
     minor as the region's identifier). iOS reports state changes of a *region*, not which
     beacon matched it, so a single fleet-wide region (UUID + major) would give one enter
     when the first aircraft comes into range and one exit when the last one is gone, and
     telling aircraft apart would need ranging. With a region per aircraft, the OS names the
     aircraft in each enter and exit, and no ranging is needed. Monitoring wakes or relaunches
     the app **even after it was terminated** (it needs "Always" location permission), and
     the wake (about 10 s, about 30 s with a background task) is enough to queue the event and
     try the upload. Exits are reported about 30 seconds after the signal is lost.
   - **iOS allows 20 monitored regions per app**, shared with geofences (the app has none)
     and across every account in the app. No operator's fleet is expected to pass 19
     aircraft. A pilot signed in to two operators whose fleets together pass 20 gets the
     regions of the account used most recently, and the app says so in the auto-log setting.
   - On launch, and whenever the aircraft list changes, the app re-registers the regions and
     calls `requestState(for:)` on each one. A region that reports *inside* is recorded as a
     `beacon_enter` at that time, so a phone already sitting in an aircraft when its regions
     were registered isn't missed.
   - Android: the **AltBeacon Android Beacon Library** (see "Native module") with its
     `IntentScanStrategy`: one hardware scan filter on the UUID and major, and a library
     region per aircraft. A scan result always carries the full beacon identity, so there's
     no region limit. Android only infers an exit from the beacon going unheard, so exits can
     arrive late when the OS is scanning rarely (screen off, some OEMs), and Doze can hold
     the upload until its next maintenance window (the queue covers that). It needs the
     Bluetooth scan and background location permissions (beacon scans can't use
     `neverForLocation`).
2. **Sightings (Android only)**, `{ kind: 'beacon_seen', t, minor }`, at most one a minute
   per aircraft while the phone is inside its region. Android infers exits from silence, and
   its scanning can stall with the screen off, so on Android "no exit yet" isn't enough to
   say the phone is still inside. The Worker counts an Android phone as inside an aircraft
   only up to 2 minutes after its last sighting (see "The matching rule"). The scan results
   arrive through `IntentScanStrategy` anyway, so sightings cost no extra scanning. iOS
   doesn't send them: its monitoring reports exits itself.
3. **Monitoring on / off**, `{ kind: 'monitoring_on' | 'monitoring_off', t }`, whenever the
   auto-log switch changes, location or Bluetooth permission is granted or revoked, or the
   regions are re-registered. The Worker needs to tell a phone that was monitoring and saw
   nothing (evidence that the pilot wasn't in the aircraft) from one that wasn't monitoring
   (no evidence at all). Bluetooth being turned off is recorded when the platform reports it
   (Android broadcasts it; iOS only finds out at the next wake), so a phone with Bluetooth
   off can briefly look like it was monitoring and saw nothing. The matcher's response to
   that is to clear an assignment, not make a wrong one (see "Contrary evidence").
4. **Location fixes**, `{ kind: 'location', t, lat, lon, accuracy_m }`, at low accuracy and
   only around aircraft: one at each beacon enter and exit, and periodic updates while the
   phone is inside an aircraft's beacon region. iOS starts location updates from the beacon
   wake. Android uses `PendingIntent` location updates, with no foreground service, which the
   OS throttles to a few an hour in the background (on Android the beacon events matter
   more). The updates also give the app the background time it needs to upload.

No geofences, no continuous GPS outside an aircraft, no Android foreground service.

### Upload: in service at takeoff, queued after

The phone has service on the ramp and through the first minutes of the climb-out, which is
enough to decide the flight. After that it's usually out of range until it's back near base:

- Each event gets a client-generated ID and goes into a **local SQLite queue** first. The
  queue is capped at 14 days or 10,000 events, oldest dropped first.
- The app uploads the queue to `POST /api/presence/events` **as soon as there's a
  connection after each event**, so the taxi and climb-out evidence reaches the Worker
  minutes after takeoff. Whatever was recorded out of range goes up on the next wake with a
  connection, when the app is opened, or from `expo-background-task`. A batch is removed from
  the queue only after the Worker confirms it.
- Each batch carries the phone's `as_of` time: the phone's record is complete up to then.
  The Worker needs it to know a beacon was *still* in range (no exit up to `as_of` means
  the phone was still inside, subject to the Android sighting rule), and to know how far the
  phone's evidence reaches (see "Covered span").
- The Worker inserts with `INSERT OR IGNORE` on `(user_id, client_event_id)`, so a batch
  that's retried after a dropped connection is stored only once. It turns `minor` into an
  aircraft tail when it stores the event, so moving a beacon to another aircraft later doesn't
  change past evidence.

### The matching rule (Worker)

Pilot P is the user's `users.pilot_id`. T is the tracker, A an aircraft, and F a flight on
T. There's no fixed decision time. **The matcher re-evaluates F whenever new evidence or a
new flight state arrives, and the answer firms up as the evidence grows.** Right at takeoff,
the pilot's phone is still inside the regions of the aircraft parked around it, so there are
several candidates and nothing is decided. As the neighbours' exits arrive (about 30 seconds
on iOS, minutes on Android) the candidates narrow, and the matcher assigns as soon as one is
left. Once F has landed and the queued in-flight events are in, the same rule gives the
final answer. Each run writes only when its answer differs from what F has, so re-running it
with the same evidence changes nothing.

**Covered span.** For P and F, the covered span is the part of F's airborne time (takeoff to
landing, or to now while F is in progress) during which P's phone was monitoring (between a
`monitoring_on` and the next `monitoring_off`) and that P's evidence reaches (up to P's
`as_of`). It's the part of the flight about which P's phone has something to say, including
"nothing seen". It's empty for a phone that's switched off, has auto-log off, or hasn't
uploaded since takeoff.

**Inside A.** P's phone is inside A from a `beacon_enter` for A to the next `beacon_exit`
for A, or to `as_of` if there's none. On Android, a stretch more than 2 minutes after the
last `beacon_seen` for A (a stalled scan) is unknown: it isn't counted as inside A, and it's
removed from the covered span so it doesn't count against A either.

**Rule 1: P was in A on F** if:

1. P's covered span is at least **2 minutes** long. Otherwise an upload seconds after
   takeoff could cover a span too short for any exit to have arrived. Two minutes is four
   times iOS's exit delay.
2. P's phone was inside A for at least **80%** of the covered span. The slack is for a
   phone in a bag losing the signal.
3. A is the only aircraft that passes 2.

Before the neighbours' exits arrive, more than one aircraft passes 2, so rule 1 says nothing
yet. Two aircraft can only both pass if the phone stayed in range of both for the whole span
(they're parked side by side and P never left), which rightly stays undecided.

**Rule 2: P was not in A on F** if P's covered span is at least 2 minutes long and P's phone
was inside A for less than **20%** of it. Between 20% and 80% is inconclusive and counts as
neither. Rule 2 is what makes silence count: a phone that was monitoring through the flight
and never saw A's beacon says P wasn't in A. A phone that wasn't monitoring says nothing.

**Rule 3: P's phone was with T on F** (needed only when T has no fixed side): **at least
two** of P's location fixes from 30 minutes before takeoff to the end of P's covered span
each lie within 2 km of T's own point nearest in time (and at most 10 minutes from it), and
none lies further away. T's points include ground points, so the boarding fix at the ramp
counts.

**Deciding, by the tracker's known side:**

- **Pilot fixed** (P is known): assign the A for which rule 1 holds.
- **Aircraft fixed** (A is known): assign the P for which rule 1 holds. If rule 1 holds for
  more than one P (two app users aboard), assign nobody; two pilots aboard is out of scope.
- **Neither fixed:** assign the one (P, A) pair for which rules 1 and 3 hold. Without
  location fixes, fall back to **elimination**: assign the pair when it's the only one that
  fits, meaning exactly one pilot's phone passes rule 1 for some aircraft over F's airborne
  time, and that aircraft isn't already accounted for (no other tracker's flight airborne at
  the same time has it as its aircraft). Elimination is weaker than location: a pilot
  without the app, or a pilot sitting in a parked aircraft for the length of someone else's
  flight, can make it pick wrongly. So it's recorded as its own actor (below), and it sets
  T's `current_*` only after F has landed and the pair is still the only fit over the whole
  flight.

If there's no answer yet, F keeps what it has: whatever the sticky `current_*` stamped, or
nothing.

**Contrary evidence: clear.** If rule 2 holds for F's assigned pilot and aircraft (the
assigned pilot's phone was monitoring but not in the assigned aircraft), the matcher
unassigns the side it fills in for T: the aircraft on a pilot-fixed tracker, the pilot on an
aircraft-fixed one, both on a tracker with neither. On a tracker with neither, a fix from the
assigned pilot more than 2 km from T's nearest point does the same. If another answer exists,
it assigns that instead. This covers a pilot without the app flying after someone else: if
the previous pilot's phone was monitoring elsewhere, the previous pilot is cleared rather
than inherited. If that phone wasn't monitoring, there's no evidence either way, and the
known risk under "Assignments stick" remains.

**`current_*` follows T's latest flight only.** The matcher sets or clears T's `current_*`
from its answer for T's most recent flight. Correcting an older flight after a late upload
doesn't touch `current_*` once T has flown again since.

**Assign** with `assignmentStatements()` for that flight, which restamps its points too. The
actor is recorded as "auto-assign (beacon)", "auto-assign (beacon + location)" or
"auto-assign (beacon, by elimination)", with a NULL `user_id`. (`recordedBatch` takes a request context today. The matcher needs a variant that
takes the database and an actor name, since it runs in the poller and in the upload route.)
Restamping the in-progress flight's points is enough to make it stick through segmentation's
rewrites, because segmentation takes the first stamped point, and points stored afterwards
are stamped from the new `current_*`.

**When it runs:** on each upload, for flights overlapping the uploaded events' time range,
and after each poll's segmentation, for flights that have just landed (landing ends the
airborne span, which can change the percentages). Flights that landed more than 14 days ago
(the phone queue's cap) aren't re-evaluated.

**What it never overwrites:** a flight whose pilot or aircraft a person set (an
`edit_history` row for it with a non-null `user_id`).

**Rollout: off by default, shadow mode first.** The matcher writes assignments that the
dashboard, duty log and accounting all show, so a wrong one ends up in compliance records.
It's gated by a per-instance setting, `auto_assign` in `settings`, with three values:

- `off` (the default): presence events are stored, and the matcher doesn't run. An operator
  without beacons never has it running.
- `shadow`: the matcher runs and records what it would assign, in a `matcher_log` table
  (flight, the answer, the rule and evidence that produced it, and the flight's actual
  assignment at that time), without writing flights or `current_*`. Settings shows the
  recent rows ("would have assigned Pat to N123 · actual: Pat"), so an admin can see how
  often it agrees with them.
- `on`: it assigns as described above, and keeps writing `matcher_log`.

Run each hosted operator in `shadow` for a few weeks, and switch to `on` only once its log
agrees with the real assignments. This is a server-side setting, not one of the bootstrap
feature flags ruled out for the app.

**Not in v1:** two pilots aboard, and "Did you fly N123?" prompts for ambiguous flights. Add
them later if unassigned flights with evidence turn out to be common.

### Schema

- Phase 6: `users.pilot_id` (`REFERENCES pilots(id) ON DELETE SET NULL`, a partial unique
  index so only one user links to each pilot). Done: migration `0005_user_pilot.sql`, in
  `me` (bootstrap, GET /api/me, the pairing response) and GET /api/users, set with
  `PATCH /api/users/:id` from Settings → Users → Designate pilot (admins).
- Phase 8:
  - `trackers.current_pilot` (`REFERENCES pilots(id) ON DELETE SET NULL`) and
    `trackers.current_aircraft` (`REFERENCES aircraft(tail_number)`);
  - `matcher_log` (see "Rollout: off by default, shadow mode first"), pruned with
    `presence_events`;
  - `aircraft.beacon_minor` (UNIQUE where not null; `aircraft` has no `edit_history`
    triggers, so it's a plain `ADD COLUMN`), plus the `beacon_uuid` and `beacon_major`
    settings;
  - `presence_events` (`id`, `user_id` → users `ON DELETE CASCADE`, `client_event_id`,
    `kind` (`beacon_enter`, `beacon_exit`, `beacon_seen`, `monitoring_on`,
    `monitoring_off`, `location`), `t`, `aircraft_tail`, `lat`, `lon`, `accuracy_m`,
    `received_at`,
    `UNIQUE (user_id, client_event_id)`), pruned after 30 days by the cron. The batch's
    `as_of` goes in a `presence_as_of` row per user, or as a `kind = 'as_of'` event.

### Native module

No maintained Expo module covers background iBeacon monitoring on both platforms. Write one
local **Expo module** (`apps/mobile/modules/wingbeat-presence`, Swift + Kotlin, in the Expo
Modules API) that exposes only what this plan needs: start/stop monitoring one beacon region
per aircraft (UUID, major, minor), and a queue of per-aircraft enter/exit events (plus
sightings on Android, and monitoring on/off) that the JS background task drains into the
upload queue.

- **iOS:** CoreLocation `CLBeaconRegion` monitoring, one region per aircraft, written
  directly. It's a small API. No ranging.
- **Android:** wrap the **AltBeacon Android Beacon Library** (Apache 2.0, maintained, the
  usual choice for this) instead of hand-writing `PendingIntent` scans. It already handles
  the work that's hard to get right: scan throttling, background limits on different OEMs,
  the Android 12+ Bluetooth permission split, and region monitoring that survives the app
  being killed (its `IntentScanStrategy`).

Use `expo-location` for the location fixes instead of reimplementing them.

### Policy and privacy (plan time for these)

- iOS "Always" location and Android background location both get extra store review. The
  purpose strings and the Play declaration video must describe exactly this feature.
- **Decided (2026-11-15): the "Always" purpose strings change in phase 8's native build, not
  before.** Since build 7 (v0.6.1, 2026-11-17) the binary has no location module, strings or
  background modes at all: `expo-location`, `expo-task-manager` and `expo-background-task`
  were uninstalled and their config plugins removed from `apps/mobile/app.config.ts`, because
  App Review asks about permissions and background modes the app doesn't use. Phase 8's build
  reinstalls them, with "Wingbeat shows your position on the map." for
  `locationWhenInUsePermission`, and `locationAlwaysAndWhenInUsePermission` and
  `locationAlwaysPermission` as: "Wingbeat uses your location in the background, only
  near your aircraft, to log the flights you fly to you automatically. You can turn this off
  in Settings." The setting it names is the auto-log switch below. Any change to these strings
  changes the fingerprint, so it waits for that build to keep OTA updates reaching the current
  one. Passive matching ships before the first App Store review, so the review sees strings
  that match what the app does.
- Ask for permission at the point of use (the "auto-log my flights" switch), never at first
  launch. The app must work fully with "While using" permission or none. Without location,
  only trackers with a fixed pilot or aircraft can be auto-assigned.
- Location is recorded only around aircraft beacons, so it's near flights by construction.
  It's kept for 30 days, pilots can see and delete their own events, and the docs site
  documents all of this.

## Decision 6: the self-hosted in-app purchase

**Deferred to phase 9, built when the first self-hoster asks for the app.** The design below
stands. Until then the app pairs only with hosted instances (see "Auth and pairing").

**What it unlocks:** using the app with an instance that isn't hosted by Dumm Software,
including push through the relay. With hosted instances everything is free and there's
never a paywall.

**How the app knows:** when pairing, the app asks the relay about the instance's host. The
relay says `hosted` (free) or `self-hosted` (purchase needed). A host the relay doesn't know
counts as self-hosted: the app needs the purchase, and push stays off until that instance's
admin enables app push (Decision 4). The paywall appears only on the pairing screen for a
self-hosted instance, which keeps it out of the hosted operators' way.

**What to sell: a one-time $10 unlock per user** (a non-consumable in-app purchase on each
store). A store purchase belongs to one store account (one person), not to an instance, so
each person who uses the app with a self-hosted instance buys it once. It then covers every
instance they pair with, and every device signed in to the same Apple ID or Google account.
A purchase on iOS doesn't carry over to Android, or the other way round, since each store
only knows its own purchases. Notes:

- **Store commission:** enroll in Apple's **Small Business Program** and use Google's 15% tier
  (both for developers under $1M a year), so the commission is 15%, not 30%, and you get about
  $8.50 per sale. Enroll after the organization conversion, under the LLC.
- **Restore Purchases** must be offered (App Review requires it for non-consumables).
  StoreKit and Play Billing both return a non-consumable's purchase on a new device.
- **Family Sharing:** optional. Leave it off at first.
- **Running cost:** with a one-time price, new sales pay for the relay, not renewals. The
  relay's cost is small (one Worker plus D1), so this works. A subscription can be added
  later for something that costs more per user, such as Live Activities or offline map
  storage.
- **Per-instance licenses** (an instance owner paying once for all of their users) aren't in
  scope. If operators ask for them, they'd be sold outside the stores, like the hosted
  service.

**Verification: checking that a purchase is real.** When someone buys the unlock, the store
gives the app a proof of purchase. The relay can't take the app's word for it that it paid,
so it checks that proof with the store before sending pushes to that device. It also has to
notice refunds. There are two ways to do this:

- **Do it ourselves (decided).** The app uses an in-app purchase library (`expo-iap`)
  to show the store's purchase sheet and get the proof. The relay checks it:
  - **iOS:** StoreKit 2 transactions are signed by Apple (JWS). The relay verifies the
    signature against Apple's root certificate, with no call to Apple.
  - **Android:** the relay calls the Google Play Developer API with the purchase token
    (using a Play service account).
  - **Refunds:** Apple's App Store Server Notifications (a webhook to the relay) and
    Google's voided-purchases API (polled daily, or Real-time Developer Notifications)
    revoke the entitlement.

  For a one-time purchase this is a few hundred lines in the relay. The hard part of doing it
  yourself is subscription renewals, grace periods and billing retries, and a one-time
  purchase has none of those.
- **RevenueCat (not used):** a third-party service that does all of the above for both stores. Its SDK
  goes in the app, it keeps a dashboard of purchases and revenue, and it sends the relay a
  webhook when an entitlement starts or ends. It's free up to a monthly revenue threshold,
  then takes a small percentage. It mostly pays off for subscriptions or price experiments,
  and it adds a third party that sees every purchase.

The relay stores each entitlement under the store's original transaction ID (iOS) or order
ID (Android), and links each `relay_device_id` that presents it. A refund then revokes every
device at once, and Restore Purchases on a new phone just links one more device.

**Licensing:** the app is **AGPL**, like the Worker, and lives in this repo under
`apps/mobile`. Anyone could build their own copy, but it couldn't use your EAS push
credentials or your relay, so the purchase still means something: it pays for push through
the relay and for the convenience of the store build. `CLA.md` grants the rights to
distribute contributions to "the Project" under either license, which covers `apps/mobile`
as long as it stays in this repo under the same license. That's what lets you publish
contributed code in the store build.

**Timing:** after the Apple organization conversion, so tax and banking are set up once, for
the LLC (Decision 1).

## The app itself

### Stack

- Expo (current SDK at start; cud-app is on 57), **dev builds** (not Expo Go, because of
  the native modules), New Architecture.
- **Expo Router** with **native tabs** (`NativeTabs`: a system tab bar on iOS, including the
  current glass style, and Material on Android) and **native stack** headers (large titles,
  native back gestures).
- **`@expo/ui`** (SwiftUI on iOS, Jetpack Compose on Android) for forms, pickers, menus,
  switches, date pickers and bottom sheets. Wrap a component with its own JS only where
  `@expo/ui` has no equivalent, and keep each such fallback in one place.
- `expo-notifications`, `expo-secure-store` (session token), `expo-sqlite` (flight store
  and presence queue), `expo-location`, `expo-task-manager`, `expo-background-task`,
  `expo-web-browser`, `expo-updates`.
- `@maplibre/maplibre-react-native`.
- **Sentry** (`@sentry/react-native` and its Expo config plugin) for crashes and JS errors.
  EAS Build and EAS Update upload source maps, so stack traces from OTA updates point at real
  code. Errors are tagged with the instance host and API version but carry no flight or
  location data. Sentry is a third party, so it goes in the privacy labels.
- **Tests:** Jest for app-side logic that isn't in core (core keeps its own tests in
  `npm test`), and a few **Maestro** flows (pairing, Live, flight detail, sign-out) run
  against a dev build before each store release.

### Data and sync

The app uses the web's sync protocol unchanged, through `@wingbeat/core/flight-store`:

- **How it works today.** For each tracker, `/api/flights/complete?since=<modified_at>`
  returns the flights changed since the cursor, with their points. `/api/flight-corrections
  ?since=<edit_history id>` returns corrections changed since its cursor, plus deleted keys
  (or a full reset). Flights are merged by tracker and time overlap, and corrections are
  applied when read (`applyFlightEdits()`).
- **First sync is the full history.** Cursors start at 0, and `/api/flights/complete` has no
  date window, so a new account downloads every flight with its points once. After that, each
  poll returns only the flights that changed, usually the last one or two. The web has run
  this within `localStorage`'s ~5 MB cap, so real histories are a few MB at most, which is
  fine for a one-time download. Add a date window only if a real operator's history turns out
  large. (Note: `_fsSave` ignores quota errors, so a web store that outgrows the cap silently
  stops being saved and fetches everything on every load.)
- **Storage:** the same JSON blob as the web, one per account (`createFlightStore` per
  account, keyed by host and user), in `expo-sqlite/kv-store` through its async API, so a
  large parse or write doesn't block the JS thread. It's written only when something changed,
  as on the web.
- **Cache version:** the blob carries a format version. If an update changes the format, the
  app drops the cache and syncs again.
- **When it refreshes:** on a timer only while the app is in the foreground, when it returns
  to the foreground, and when a notification is opened. Background fetch and silent pushes
  aren't relied on, since iOS throttles both.
- **Edits are online-only in v1.** The flight form already saves with `base_history_id` and
  detects conflicts, so the app gets the same conflict check. Queueing edits made offline is
  out of scope.
- **Known gap (web too):** a flight the server deletes stays in the cache, because merging
  only replaces flights that overlap a new one. That rarely matters. Fix it in the protocol
  for both clients if it ever does.

### Screens (v1)

Pilots and dispatchers/owners are both first-class. Everyone gets the same tabs, except that
the Duty tab shows by default only to an admin or a user linked to a pilot. Settings →
Appearance → Show Duty changes that per account (`duty-tab` in `prefs.ts`, `duty-tab.ts`), and
while the tab is hidden, Settings → Duty Log (under Your Account) opens the same log in
Settings' stack (`settings/duty/`), since a hidden tab can't be navigated to. Which tab opens
first, and what Live emphasizes, depends on the user. A user linked to a pilot
(`users.pilot_id`, Decision 5) opens on **Duty log** with their own month and "my flights"
first, unless they've hidden the Duty tab. Everyone else opens on **Live**.

Times follow the same rule as the web: the operator's timezone with its abbreviation, from
core's `time`, whatever the phone's zone (see "Times and the operator's timezone"). For an
account whose operator is in another zone, that's the only correct reading of a duty log.

- **Live:** map with tracker positions and in-flight tracks, and the status cards in a bar
  along its top (from the same data the dashboard's `aircraft-cards` uses).
- **Flights:** list with day grouping and filters, and a flight detail with its track on the
  map, times, labels and assignment. Admins can edit assignment.
- **Duty log:** month view and totals from `@wingbeat/core/duty`, with day planning for the
  signed-in pilot. The PDF is compiled in a hidden WebView from core's Typst source and
  shared (decided 2026-11-13; see "Feature parity with the web").
- **Settings:** accounts (instances), notification subscriptions, auto-logging and
  permissions, theme, and **Delete my account** (see "Account deletion"). The instance's
  settings come later, natively (phase 11).

### Auth and pairing

- Add `Authorization: Bearer <session token>` to the session middleware for non-admin
  paths. Admin paths stay `POLLER_SECRET`-only, and a session bearer must never satisfy
  them. Add tests in `test/worker-auth.test.mjs` for both.
- **A failed bearer auth returns `401` JSON, on any path, never the `/login` redirect.** The
  app treats a `401` as "this session was revoked or expired". It marks that account signed
  out and offers to pair again, without retrying. Requests without a bearer stay as they are:
  `/api/*` gets a `401` JSON and a page redirects. Test both in `test/worker-auth.test.mjs`.
- **An `Authorization` header decides how a request is authenticated**, not `Accept`, so a
  cookie request's behavior can't change. A request with the header is judged by the bearer
  alone, and any cookie it also carries is ignored. Test a request with a valid cookie and an
  invalid bearer (`401`), a cookie-only request to an API path without a valid session (`401`,
  as today), and one to a page (the redirect, as today). So nothing in front of an instance
  may add an `Authorization` header (HTTP basic auth on staging, say): every browser request
  would then be a `401`. Neither staging nor the hosting layer adds one. (Considered and
  declined 2026-11-11: letting a header that isn't `Bearer` fall back to the cookie. It would
  only matter for basic auth in front of an instance, and one rule is simpler to reason about
  and test.)
- The middleware change ships as **its own deploy**, ahead of `/api/app/pair` and
  `DELETE /api/me`, so if web sign-in breaks, the cause is obvious and the revert is small.
- **Session lifetime:** app sessions use the existing sliding expiry unchanged (90 days idle,
  `last_seen_at` refreshed on use). Background uploads and push-driven refreshes count as use,
  so a phone with the app installed rarely goes idle that long. One that does gets the `401`
  path.
- **Pairing, primary path: the in-app QR scanner.** Web Settings → Devices → "Add phone"
  shows a QR code of `wingbeat://pair?host=<instance>&token=<device-link token>`. The user
  scans it from the app's own "Add account" screen (`expo-camera`). The token goes from the
  camera straight into the app, never through the OS's URL routing. The app exchanges it with
  a new `POST /api/app/pair`, which uses the same consumption logic as `/join/:token` but
  returns the session token as JSON instead of setting a cookie, and names the session from
  the app's device info. Invite links work the same way for new users.
- **Fallback: the `wingbeat://` link itself** (scanned with the system camera, or tapped on
  the phone that shows it). Custom schemes aren't exclusive: on Android another app can
  register `wingbeat://` and receive the token. That's acceptable only because the token is
  single-use and expires in 15 minutes, and a stolen pairing shows up in the Devices list.
  Universal Links / App Links would be exclusive, but they can't cover self-hosted domains,
  since the app's associated domains are fixed at build time. So the scanner stays primary.
- **Links to a flight (2026-11-25).** Hosted instances do have Universal Links, for flights'
  URLs only (`/flights/<tracker id>/<tracked start>` or `/flights/manual/<id>`,
  core's `flight-link`), never for sign-in or invite links. Each instance and the docs site (the
  wildcard's base domain, which the `*.` entry doesn't itself cover) serve `apple-app-site-association`, `+native-intent.ts` sends the URL to
  `flights/link.tsx`, and `associatedDomains` in `app.config.ts` takes effect from build 9; on
  earlier builds the link opens the web. Android (`assetlinks.json`, intent filters) isn't done.
- **Sign in with the browser (added 2026-11-15).** Someone signed in to the web in Safari on
  the same phone has no second screen to scan from. The Add account screen's "Sign in with
  Browser" button covers that, and is the main path on a phone:
  1. The user types their Wingbeat address (`seahawkair`, or the whole host or URL). A bare
     name gets `.wingbeat.dummthings.dev` appended, and the hosted-only check below applies.
  2. The app makes a PKCE `code_verifier` (two native `uuidv4`s, 244 random bits), its
     S256 `challenge`, and a `state`, and opens
     `https://<host>/app/connect?challenge=…&state=…` with `expo-web-browser`'s
     `openAuthSessionAsync(url, 'wingbeat://connect')`. That's `ASWebAuthenticationSession`
     on iOS: not ephemeral, so it shares Safari's cookies, and the callback goes only to the
     app that opened it, never through the OS's URL routing.
  3. `GET /app/connect` (outside the auth middleware: it reads the session cookie itself).
     Signed in: "Connect the Wingbeat app to <name>'s account?" and a Connect button. Not
     signed in: says so and how to sign in on the web first (there's no login form, only
     links). Connecting is always a tap, a `POST`, never silent.
  4. `POST /app/connect` makes a device-link token as `/api/me/device-link` does, with the
     challenge stored in `invite_tokens.code_challenge` (migration 0008), and redirects
     (`303`) to `wingbeat://connect?token=…&state=…`. The CSP's `form-action` allows
     `wingbeat:` for this redirect.
  5. The app checks `state` and redeems the token with `POST /api/app/pair` plus
     `code_verifier`. A token with a challenge is refused without the matching verifier, and
     by `/join/:token` altogether, so a token caught on its way to the app is useless.

  iOS keeps a home-screen web app's cookies apart from Safari's, so someone who only uses
  Wingbeat from the home screen isn't signed in as far as this flow sees. For them, and as a
  second path, the web's sign-in link card (Settings → Devices → add a phone) has an "Open in
  Wingbeat app" button on phones: it opens `wingbeat://pair?host=…&token=…`, which the app
  confirms before signing in, like any opened link.
- **Hosted instances only, until phase 9.** Before pairing, the app checks that the host is
  a subdomain of `wingbeat.dummthings.dev`, where every hosted instance lives (decided
  2026-11-11, instead of a published list, since no customer has its own domain). A host that
  isn't gets "Self-hosted instances aren't supported yet", not a paywall. In phase 9 the
  relay's `hosted` / `self-hosted` answer (Decision 6) replaces the check.
- The app keeps a list of `{ host, token, user }` accounts in `expo-secure-store`, since
  tenants are per hostname. The session list in web Settings already lets a user sign out a
  lost phone.

### Email sign-in, email invites and finding your instance (proposed 2026-11-15)

Built for the web on 2026-11-17 (`app-polish`, not yet deployed; "Status" below). The user reviewed it on 2026-11-15, settled most of the
open questions ("Decided" at the end), and held off then ("I don't want to implement this
now, just write it up"). On 2026-11-17 they started it and approved simplifying 1 and 2 to
reuse the join links. It started from the user's note that typing the
instance's address is "a little awkward for the app-first flow", and their follow-up: "I'll
also want to be able to invite new users through email (so the existing admin user would be
able to create a new user, enter their email, and the invite would be sent with a link that
would verify that user's email and sign them in)", and "maybe the app signup flow should
require the user to find their hosted instance by searching from a list of instances I host
(or put in their own) before putting in their email, instead of having a central directory
of user emails".

**Why.** Today there's no sign-in form at all: a user gets in only through a link someone
already signed in made (an invite, or a device link from Settings → Devices). Someone who
loses every signed-in device needs an admin to send a new invite. A phone without a signed-in
browser has only the scanner. Email gives each instance a way in that needs nothing but the
user's inbox, and lets the app start from nothing.

**The shape: each instance owns its users' emails; there's no central directory.** Every
instance stores and checks its own users' addresses, exactly as it owns their sessions now.
The app finds the instance first (a typed address, as now, or a searchable list of the hosted
instances if that's built, see 3), then asks that instance for an email code. Nothing outside the
tenant learns who has an account where, so no new store of personal data is shared across
tenants. Self-hosted instances get the same flow once they configure email sending. The cost:
someone on several instances adds each one separately. That's rare today (one customer), and
the central directory below stays possible later without undoing any of this.

#### 1. Emails on users, sent as join links (web, admin)

Revised 2026-11-17 (the user approved): an email is a `/join/<token>` link, so the email
features reuse `invite_tokens`, `redeemJoinToken` and the `/join` pages instead of adding a
codes table and a link page of their own. That page is already safe from mail scanners (its
`GET` only shows a button; the `POST` signs in), already offers "Open in Wingbeat app" on an
iPhone, and the app already redeems the same tokens at `POST /api/app/pair`.

- **Several addresses per user** (the user, 2026-11-17: "I'll want to be able to add
  multiple email addresses to an account"; and "make sure that we don't allow two users to
  have the same email address listed"). **Migration `0009_email`**: a `user_emails` table
  (`user_id`, `email` lowercased and `UNIQUE`, so an address belongs to one user at most;
  verified addresses only), and on `invite_tokens`: `email` (the address the link was sent
  to), `code_hash` and `attempts` (2). The token rows fit the table's existing CHECK (an
  `invite` keeps its name and role, a `device_link` its `user_id`), so it isn't rebuilt.
  Neither table has an `edit_history` trigger.
- **One rule verifies addresses: redeeming a token that has an `email` adds the address to
  that user's**, since opening the link proves the inbox. Redeeming an invite creates the
  user with it. An admin adding an address, an email invite, a user adding their own and a
  sign-in from `/login` all send the same kind of link; until it's opened, the address is
  shown as pending (from the unused token). The user accepted the one consequence
  (2026-11-17): a link sent to an address an admin mistyped signs in whoever opens it, as a
  forwarded invite does. An address another user already holds is refused when added (409),
  and if two users were each sent a link to it, the first opened gets it: the other
  redemption still signs in but adds nothing (`ON CONFLICT DO NOTHING`). An emailed link
  opened in its own user's signed-in browser only confirms the address, without a second
  session.
- **Invite by email.** The admin's invite form gets an optional Email field (`InviteRequest`
  in `packages/core/src/api/…-requests.ts` gains `email`, or the handler never sees it). With
  one, `POST /api/invites` stores it on the token and emails the link (expiry 7 days, as now),
  with the inviter's name and the instance's name. Without one, invites work as today (copy
  the link).
- **An admin adds a user's addresses** in the Users list (**Email**; `POST/DELETE
  /api/users/:id/emails`): the instance emails the address a device link (expiry 7 days) that
  confirms it and signs in. Until it's opened, the Users list shows it as not confirmed. A
  user adds and removes their own in Settings → Email addresses (`GET/POST/DELETE
  /api/me/emails`). Only admins see other users' addresses.
- **Email sign-in (2) only ever matches `user_emails`**, which holds only addresses
  confirmed this way.

#### 2. Sign in with an email code (web first)

- **`/login`** (today the "no access" page) gets an Email field. Submitting it makes a
  device link for the user with that address (`email` set, expiry 15 minutes) and emails
  the `/join/<token>` link and a 6-digit code ("The email should absolutely carry a link that
  does the whole sign-in"). The link signs in the browser that opens it. The code covers
  reading the email on another device: the page moves on to a code field, and email + code
  signs in that browser (`POST /login/code`, which redeems the same token through
  `redeemJoinToken`). The demo tenant's sign-in stays on the page.
- **The code** is stored hashed (`code_hash`) on the token. The code form sends the email
  with the code, matched against that address's newest unused, unexpired token, so the
  browser holds no request id. 5 wrong tries (`attempts`) use the token up, link included;
  each try claims its attempt before the code is compared, so tries sent at once get no more.
  Guessing needs a new email, which the rate limits cap.
- **No account enumeration.** `/login` answers the same way whether or not the address has
  an account ("If that address has an account here, we've sent a link and a code"), and
  sends after the response (`waitUntil`) so its timing doesn't differ either; `/login/code`
  makes the same write whether or not a token exists.
- **Rate limits** (decided while building, tightened in review the same day): per address in
  D1, which needs no config: an address gets at most 3 sign-in emails until they expire (15
  minutes; a used or burned token still counts) and 10 a day, which caps guesses at its code
  at 15 per 15 minutes and 50 a day. A user's address confirmations are capped at 5 addresses
  and 10 unopened links (resends add a link rather than replacing one). Per IP: the Workers rate-limiting binding `LOGIN_RATE_LIMIT` on `POST
  /login` and `/login/code`, keyed `<tenant>:<CF-Connecting-IP>`, optional (the hosting repo
  sets it; a self-hosted instance may not). The binding counts per Cloudflare location and
  isn't exact, which is fine for this.
- **Wording.** `joinHTML` gets a sign-in variant ("Sign in as <name>?") for a device link
  sent by email, and `appConnectSignedOutHTML` points to `/login`.
- **The app** gets email sign-in through "Sign in with Browser": its auth session shows the
  signed-out connect page, which leads to `/login`, and the code signs in there. A native
  email option comes later, only if that isn't enough.
- **Sending:** Cloudflare Email Service through a `send_email` binding (`EMAIL`), from
  `EMAIL_FROM` with the display name `EMAIL_FROM_NAME` (Worker vars). The hosting repo sets
  the binding and both vars (`accounts@wingbeat.dummthings.dev`, "Wingbeat Accounts"); this
  repo only reads them, and names the instance (its app name and host) in each email, since
  one Worker serves several tenants. The sending domain `wingbeat.dummthings.dev` is
  onboarded to Email Sending on its own (a subdomain is a separate sending domain; the apex
  `dummthings.dev` already is). Without the binding (a self-hosted instance without email),
  the email features (the invite Email field, the Users list's and Settings' email fields,
  `/login`'s form) don't appear, and the instance works as today. Tests stub the binding in
  Miniflare.
- Each route gets request and response schemas in core and shape tests in
  `test/worker-sql.test.mjs`.

#### 3. The app: find your instance, then sign in

Undecided ("I'm not sure if I want to move forward with the instance list"). Without it,
step 1 below stays the address field the Add account screen has now, and step 2 is the same.
With it, the Add account screen becomes:

1. **Find your Wingbeat:** a searchable list of the hosted instances that agree to be listed
   (name and address), plus "Enter an address" for unlisted and, later, self-hosted ones.
   Before building, check `@expo/ui` for `searchable`; otherwise use a `TextField` above a
   `List`. Android: a `SearchBar` above a `LazyColumn`.
2. **Sign in to <instance>:** an Email field and "Send Code" (instances with email), then a
   code field. "Sign in with Browser" and "Scan a Code" stay as alternatives.

**The list.** Customer names are their business, so listing is opt-in: a `listed` flag
(default off) in the hosting repo's `customers/<slug>.json`, which already has `slug` and
`name`. A Worker deployed from the hosting repo serves the listed entries as a small JSON
file (decided; its hostname isn't). The docs site can't serve it, since it deploys from this
public repo. An unlisted customer types their address, as
now. A deep link or an invite email names the instance anyway, so the list only matters
when someone starts from the app with nothing.

#### 4. Later, only if needed: one sign-in for several instances

The user's first idea was a central place that knows all of someone's accounts. Two ways to
build it, if people on several instances become common:

- **Browser hub:** each instance, on sign-in, adds its address to a cookie on the parent
  domain (addresses only, never session tokens, since that cookie reaches every tenant and
  the docs site). A hub page lists them, and the app runs Sign in with Browser for each.
  Each instance still needs its own Connect tap, since it can't trust the hub's word. It
  misses home-screen web-app users (a separate cookie store) and anyone who signed in only
  on a computer.
- **Email directory:** the hub verifies the email once, then asks each hosted instance
  whether it has that address (a fan-out, so no stored directory), and signs a short-lived
  "this email is verified" statement that each instance checks with the hub's public key
  before making a session. One code covers every account. It's the first service shared
  across tenants, and the privacy policy would have to cover it.

Not planned now: the instance list plus per-instance codes covers today's users.

#### Order

1. Migration 0009, the hosting repo's binding and vars, the sending domain onboarded, and a
   test email from staging.
2. `/login` (email, link and code), admin-set emails in the Users list, email invites, and
   changing your own address in Settings: web only, one staging deploy.
3. If wanted: a native email option in the app, the instance list and the app's Find screen.

Emails are new personal data, so the privacy policy (Store review, below) covers them.
Deleting the account (`DELETE /api/me`) already deletes the user row, which takes the email
with it.

#### Decided (the user, 2026-11-15)

- The email carries a link that does the whole sign-in, as well as the code (2).
- Users can change their own email, and every address is verified (by opening a link sent
  to it) before it signs anyone in (1).
- The instance list, if built, is served by a Worker deployed from the hosting repo.

#### Decided (the user, 2026-11-17)

- Build it now, web only first ("Let's work on the email login flow, which will initially be
  web-only").
- Email links are `/join/<token>` device links and invites; no separate codes table or link
  page (1).
- An admin-entered address is confirmed by the first link opened from it, not by a code
  entered while signed in (1).
- Sender `accounts@wingbeat.dummthings.dev`, display name "Wingbeat Accounts", set in the
  hosting repo rather than here.

#### Still open

- Whether to build the instance list at all, its hostname, and whether Sea Hawk Air wants
  to be listed.

#### Status (2026-11-17)

Order step 2 is built on `app-polish` (web only), with tests in `test/worker-sql.test.mjs`
("email: sign-in, invites and addresses"; `test/worker.mjs`'s `email: true` stubs the
binding with a second Worker that records each message in D1). The bootstrap's
`instance.email` and the pages' `APP_SETTINGS.email` say whether the instance sends email.
`wingbeat.dummthings.dev` is onboarded to Email Sending (the hosting shell's wrangler 4.83
can't; a newer wrangler under Node 22 did), the hosting repo sets `EMAIL`, the sender vars
and `LOGIN_RATE_LIMIT`, and staging runs it with migration 0009 applied. The user tested it
on staging ("it seems to work great") and asked for tighter Settings wording ("Verified email
addresses can be used to sign on", a "Verify email" button), done the same day. Production
waits for the merge.

### Account deletion

Redeeming an invite in the app creates an account, so App Review (guideline 5.1.1(v)) needs
deletion **started in the app**. Settings → "Delete my account" asks for confirmation and
calls a new `DELETE /api/me`:

- deletes the `users` row, which cascades to `sessions` and that user's device-link
  tokens (`invite_tokens`) through the existing `ON DELETE CASCADE` foreign keys, and from
  sessions to `push_devices` and `push_session_subscriptions`. It also deletes the user's
  `presence_events`, and clears `users.pilot_id`;
- leaves the operator's records alone: the linked pilot, flights, duty days and corrections
  belong to the operator (they're operational records, often required to be kept).
  `edit_history` keeps its `user_id`/`user_name` text columns, so past edits stay attributed;
- refuses to delete the env-configured admin (`is_env_admin`) or the last admin of an
  instance, with a message to transfer admin first.

On a demo tenant, everyone who signs in with the demo code shares the demo user
(`demo_user_id`), which is also its only admin. There `DELETE /api/me` from the demo user
deletes only the caller's session (and so its push devices), keeps the demo user, and returns
ok, so App Review can try deletion and still sign in again.

The web gets the same button in Settings. The privacy policy states what's deleted and what
the operator keeps.

### Versions and compatibility: OTA first

App binaries and instances update independently. Phones run old builds, and self-hosted
instances run whatever Worker version they deployed. **The goal: fix every incompatibility
with an EAS Update (OTA), so users almost never need a store update to keep working.** A
store update should be needed only for a planned native change.

**Two version numbers.**

- The **runtime** is the binary's native code, identified by the `fingerprint`
  `runtimeVersion`. It changes only with a store release. An OTA update is only ever
  delivered to the runtime it was built for, so new JS can't reach a binary that lacks a
  native module it calls.
- The **client API level** (`CLIENT_API_LEVEL`) is one integer in core, compiled into every
  JS bundle. It goes up when the app's use of the API changes in a way the server needs to
  know about.

The app sends both in an `X-Wingbeat-App` header on every request, as
`level=<CLIENT_API_LEVEL>; runtime=<runtimeVersion>` (`appVersionHeaderValue()` in core's
`api/version.ts`). The Worker records it in `sessions.app_version`.

**The handshake.** `GET /api/bootstrap` returns `api_version` (the server's level) and
`min_client_level`.

- **Client too old** (below `min_client_level`): the app checks EAS Update right away. If
  an update for its runtime meets the level, it downloads it and reloads behind a short
  "Updating…" screen. That makes the fix an OTA update, with no store visit. Only when no
  such update exists, because the runtime is too old for the needed JS, does the app show
  "Update the app" with a store link.
- **Server too old** (an `api_version` below what the app supports, usually a self-hosted
  instance that hasn't been redeployed): "This server needs an update to work with this app
  version", with cached data still shown.
- **Otherwise**, updates are checked on launch and on return to the foreground, download in
  the background, and apply on the next cold start. All users get each update at once (no
  staged rollouts).

**Keeping the runtime stable, so OTA updates can fix almost everything:**

- **Native code up front.** The first store binary includes every Expo native module the
  plan uses (notifications, location, task manager, background task, camera, secure store,
  SQLite, MapLibre, Sentry, web browser, updates), even ones the JS doesn't use yet. The
  presence module (phase 8) and `expo-iap` (phase 9) are the planned native releases. Batch
  any other native change into one of those.
- **JS checks before calling native code.** Code that needs a module added in a later
  runtime checks whether it's there and hides the feature if it isn't. Then one JS codebase
  runs on every supported runtime, and `main` can always publish.
- **One update per supported runtime.** A JS fix is published to each runtime still in use.
  Normally that's one `eas update` from `main`. For an older runtime, it's published from that
  release's tag with the fix cherry-picked, which is rare as long as native releases are rare.

**Server rules that keep old clients working:**

- **Responses only grow.** New fields are optional, and response schemas allow unknown keys
  (see "The API contract").
- **Requests are forgiving.** A new request field is optional, with a server-side default.
  The server ignores fields it doesn't know (Zod's default stripping), so an old app's write
  never gets a `400` because the API grew.
- **Removal follows usage.** The server stays compatible with the newest OTA update of every
  runtime still in use. A field or route is removed only when `sessions.app_version` shows no
  active session on a client level that reads it. The usual way to break the API is: ship the
  JS that stops using the old shape, raise `min_client_level` so stragglers update over the
  air, wait until no sessions show the old level, then remove it.
- **Contract tests per supported level.** `packages/core/src/api/compat/` keeps a snapshot of
  the response schemas for each supported `CLIENT_API_LEVEL`. `test/worker-sql.test.mjs`
  checks every app route's real response against **every** snapshot, so a change that would
  break a phone in the field fails CI.

**Release practice:**

- **Ship the server and the JS together.** Duty limits and flight edits are calculated on
  the device from core, so the web and the app disagree if one ships without the other.
  Deploy the Worker, then publish the EAS Update the same day.
- **Local data is versioned:** the flight-store cache (see "Data and sync") and the presence
  queue each carry a format version, and an update that changes a format migrates or drops
  them.
- **Notifications:** unknown `type`s fall back to the home screen, and published deep-link
  paths stay valid (Decision 4).
- **A bad update:** `expo-updates` falls back to the previous update by itself if a new one
  crashes before its first screen renders. Otherwise, republish the previous update
  (`eas update:republish`), and everyone gets it on their next launch. Sentry tags every event
  with the update ID, so a bad update shows up quickly.

### Store review and privacy requirements

- **Review access:** App Review needs a working account. Run a `demo` tenant, seeded from
  the showcase sample data and kept moving by a scripted tracker. Put a pairing code in the
  review notes that doesn't expire and is limited to that tenant, plus a short screen
  recording of pairing. Use the same tenant for the Play review and the background-location
  declaration video. Settled at step 11 (2026-11-16): the hosting config marks the customer
  `"demo": true` (the Worker's `DEMO_BINDINGS`); there, the three trackers whose source is
  `demo:0`–`demo:2` read `src/demo-feed.ts`, a feed that is a pure function of the tracker
  and the time, in place of Garmin's (two always flying 40-minute legs out of Kodiak, one
  always on the ground, pilots on 8-hour shifts with a relief pilot once a week). The demo
  code (`DEMO_CODE`, `kodiak`) never expires and can be used any number of times: typed on
  the demo tenant's sign-in page, or sent by the app's "Try the Demo" on "Add account"
  (`POST /api/app/pair`), it signs in as the demo user, an admin who is a pilot. Off a demo
  tenant it does nothing. `scripts/demo-seed.mjs` seeds the tenant and imports its history.
- **Privacy policy** on dummthings.dev (required by both stores before the first
  submission). It covers what the instance stores, what the relay stores, what Sentry
  receives, the presence data rules (Decision 5), account deletion, and users' emails
  (once "Email sign-in, email invites and finding your instance" ships). Written at step 11
  (2026-11-16), then merged (the same day) into Dumm Software's company-wide policy, the one
  privacy URL: `https://dummthings.dev/privacy` (source: the `dummthings-site` repo's
  `site/content/privacy.md`), whose Wingbeat section is `#wingbeat`. The store listings use it;
  the docs site's footer links there and its old `/docs/privacy/` redirects there
  (`site/static/_redirects`). Its location section describes passive matching as coming; update
  it when presence ships in phase 8, and add emails when email sign-in ships.
- **App Store privacy labels** and the **Play Data Safety form**: precise location (presence
  features only, opt-in), identifiers (push token), crash data (Sentry), and nothing used for
  tracking. Update both when presence ships in phase 8.
- **Encryption export:** only standard HTTPS, so set `ITSAppUsesNonExemptEncryption` to
  `false` in `app.json`.

### Phase 4 progress

Phase 4 is server work for the app; none of it needs the app to exist, and it's tested
through the real Worker (`test/worker*.test.mjs`). It's built on the `app-api` branch, one
commit per step, in this order. Done: step 1, on staging since 2026-11-08 (a bad bearer gets
the 401 JSON on API paths and pages; no bearer behaves as before); step 2 (`redeemJoinToken()`
in `src/index.ts` is the one redemption both routes use); step 3 (core's API client takes
`headers` for the app's `X-Wingbeat-App`); step 4 (`deleteUserAccount()` in `src/index.ts`
is shared with `DELETE /api/users/:id`, and its last-admin check is part of the `DELETE`
statement, so two admins leaving at once can't leave none); step 5 (`api/compat/1.ts` covers
19 routes, listed in its header; the test also fails when a snapshot lists a route it doesn't call). Steps 2–5 are on
staging since 2026-11-08, with migration 0004 applied first. Production waits on the user;
there too, apply 0004 before deploying steps 2–5: every signed-in request reads
`sessions.app_version`, so without the column each one fails.
Added after step 5: `GET /api/bootstrap` returns `instance` (the app name, the operator's
timezone and the map's default view, the settings every web page gets), since the app has
no other way to read the timezone (`GET /api/settings` is admins only); level 1 includes it.
Then three review rounds (pairing builds its response from the redeem batch, one device-name
rule counted in code points, `deleteUserAccount` deletes first and reads why only on a
refusal). The reviewed branch is on staging since 2026-11-08.
Released as v0.4.0 (PR #9) on 2026-11-11. Production got step 1 alone first, then migration
0004, then the rest, each checked with curl and `wrangler tail`.

1. **Bearer sessions** (its own staging deploy, then its own production deploy, ahead of the
   rest; see "Auth and pairing"). The session middleware takes `Authorization: Bearer
   <session token>` on every non-admin path. A request with the header is judged by the
   bearer alone (any cookie is ignored), and a failed bearer is a `401` JSON on any path,
   pages included, never the `/login` redirect. A session bearer never satisfies
   `/api/admin/*`, and the `POLLER_SECRET` bearer never works as a session. Requests
   without the header behave as today. Tests in `test/worker-auth.test.mjs`.
2. **`POST /api/app/pair`**: exchanges a device-link or invite token for a session, with
   the same consumption logic as `POST /join/:token` (one shared function, so the two
   can't drift), but returns `{ token, me }` as JSON instead of setting a cookie, and names
   the session from the app's `device_name`. Outside the session middleware like
   `/join/*`. Request schema in `api/app-requests.ts`, response schema in `api/app.ts`,
   shape test in `test/worker-sql.test.mjs`. The web's "Add phone" QR code (Settings →
   Devices) comes with the app's scanner in phase 5.
3. **Version handshake**: `CLIENT_API_LEVEL`, `API_VERSION` and `MIN_CLIENT_LEVEL` in core
   (`api/version.ts`); `api_version` and `min_client_level` in `GET /api/bootstrap`; the
   `X-Wingbeat-App` header recorded in `sessions.app_version` (migration `0004_`, the
   phase's one migration), written at most when it changes.
4. **`DELETE /api/me`** and the web's "Delete my account" in Settings (see "Account
   deletion"): refuses the env admin and the last admin, deletes the `users` row and
   relies on the cascades. `push_subscriptions` and `presence_events` don't exist yet; the
   phases that add them extend the route (`users.pilot_id`, phase 6, goes with the row).
5. **The first compat snapshot**: `packages/core/src/api/compat/1.ts` freezes the response
   schemas of the routes the app calls at level 1, and `test/worker-sql.test.mjs` checks
   each of those routes' real responses against every snapshot.

Strict parsing in the web client isn't a step here: it waits on production staying quiet
(phase 1's leftovers), and issue #8 comes before it.

### Phase 5 progress

Phase 5 builds the app on the `app-shell` branch, one commit per step, in this order. No
probe app exists, so `apps/mobile` is new, and the presence module joins it in phase 8.
Settled at the start (2026-11-11):

- **Expo SDK 58** (current; cud-app is on 57), React Native's New Architecture, dev builds.
- **Core without a workspace:** `apps/mobile/package.json` depends on
  `"@wingbeat/core": "file:../../packages/core"`, and `metro.config.js` adds `packages/core`
  to `watchFolders`, so Metro compiles core's TypeScript like the app's own. The app keeps its
  own `package-lock.json`, and the root `npm test` doesn't install it.
- **The scanner reads the web's existing QR codes.** Settings → Devices already shows a
  device-link QR code of `https://<host>/join/<token>`, and invites are the same URL. The
  scanner accepts that URL as well as `wingbeat://pair?host=…&token=…`, so every link the web
  makes today pairs a phone, and the web change is only wording ("Add phone").
- **Tiles through the proxy carry the bearer.** Keyed basemaps (Carto) come through
  `/api/tiles`, which needs a session. MapLibre RN 11's `TransformRequestManager.addHeader()`
  adds `Authorization` to requests matching the account's host, and only those.

Done: step 1 (EAS project `@dummsoftware/wingbeat`, id `ab9f03ef-…`; the app runs on the
system Node 24, not the repo's `nix` shell, and EAS CLI needs `EAS_NO_VCS=1` in this jj
repo; see `apps/mobile/AGENTS.md`). Background-location modes and the full-accuracy,
motion and Face ID strings are left out of the first binary: phase 8 adds what presence
needs in its own native release.

Done: step 2. The catalog is `@wingbeat/core/basemaps`; the Worker keeps `readEnvSecret()`
and passes `clientBasemapPresets()` a has-secret lookup (`envBasemapPresets(env)` in
`src/shared/map-controls.ts`). Bootstrap's `basemaps` is optional in the level 1 snapshot,
since a v0.4.0 server can pair the app but doesn't send it: the app falls back to core's
keyless presets there. A basemap `url` may have `{s}` (`TILE_SUBDOMAINS`) and `{r}`, which
the app's MapLibre style expands itself (MapLibre takes `tiles` lists, not `{s}`).

Done: step 3. The hosted-instance check is the domain `*.wingbeat.dummthings.dev`, baked
into the app (see "Auth and pairing"). The account list and each account's token are
separate secure-store entries (`AFTER_FIRST_UNLOCK`, so phases 7 and 8 can read a token in
the background). A `wingbeat://pair` link asks before signing in, since any app or page can
open it. Settings has a minimal account list (tap to switch, long-press to remove) until
step 8.

Done: step 4. `handshake()` in `apps/mobile/src/lib/handshake.ts` decides from the active
account's bootstrap (loaded on account change and on return to the foreground); the oldest
server level the app works with is the app's `MIN_SERVER_API_VERSION`, and a server without
`api_version` counts as too old. A client too old doesn't read the update's level from its
manifest (that would mean a level in the config's `extra`, which the fingerprint hashes): it
fetches the newest update for its runtime and reloads, and if the handshake still fails with
no newer update left, it shows "Update the app". expo-updates checks on launch by itself; the
app adds the check on return to the foreground. The iOS store link waits for the App Store
record (step 12).

Done: step 5. `apps/mobile/src/lib/flight-cache.ts` keys each account's blob
`flights.v<FLIGHT_CACHE_FORMAT>.<host>.<user id>` in `expo-sqlite/kv-store`: the format
version is in the key, and blobs of other formats or of removed accounts are dropped when the
account list loads or changes. `FlightsProvider` refreshes the active trackers on core's
`nextLivePoll` schedule while the app is in the foreground, at once on return to it, and only
when the handshake is `ok`. Jest resolves core's own imports from the app's `node_modules`
(`moduleDirectories`), as Metro does.

Done: step 6. The Live tab is the map over the status cards. `apps/mobile/src/lib/map-style.ts`
builds the MapLibre style (one raster source per basemap and overlay that is on, `{s}`
expanded into a `tiles` list, `{r}` as `@2x` on a high-density screen, a detectRetina
basemap as 128 px tiles, proxy paths made absolute on the account's host), and `live.ts` the
cards, the positions and the in-flight tracks from core's `live`. `tile-auth.ts` adds the
bearer to requests matching `^https://<host>/api/tiles/` when the account's token is read.
Pills over the map pick the basemap and toggle overlays (reset to the basemap's defaults, as
on the web); the choice isn't kept yet (step 8). What both clients show moved to core:
`TRACKER_COLORS`/`trackerColor()` (`live`), `relativeTime()` (`time`), `toKnots`/`toFeet`
(new `format`) and `overlayDefaultEnabled()` (`basemaps`); the web embeds or binds them. Positions
are circles in the tracker's color (no plane icon: it needs an image asset). The map waits for
the bootstrap, so offline with no answer yet it shows "Loading…".

Done: step 7. The Flights tab lists the active trackers' effective flights (the store's
`getAll()`, removed flights left out, as on the dashboard) under sticky operator-day headings,
newest first, each with its zoned time, duration, route, assignment and remarks, a † on a
corrected time or label and a "Manual" chip (`apps/mobile/src/lib/flights.ts`). The filter
sheet uses core's `FilterState` and `matchesFlight()`, with date presets (today, the last 7,
30 or 90 operator days) instead of the web's from/to inputs, so it needs no date picker; it
lasts while the app runs and resets on an account switch, and isn't kept yet. Days don't
collapse and have no "Map all". The detail shows the track on the Live tab's map (now taking
a bounds initial view), its start and end (a manual flight's named points), and each field
with the tracker's value under a correction. An admin's "Edit" sets the aircraft and pilot
through `PUT /api/flights/assignment` (`flightAssignmentRequest()`, only what changed), then
refreshes the store; times, labels, Part 91 and removal stay on the web until phase 11.

Done: step 8. Settings lists the accounts (tap to show one, touch and hold to sign out, "Add
account"), then the active account's "Sign out" and "Delete my account", then the theme
(Light, Dark, System, as on the web). Signing out revokes the account's own session
(`DELETE /api/me/sessions/<session_id>`, a 401 counting as done) before removing it from the
phone; a signed-out account is only removed. There's no link to the web's settings (goal 5;
it was built here first, opening a device link in `expo-web-browser`, and removed). "Delete my account"
confirms, calls `DELETE /api/me`, shows the server's refusal as it comes (the shared
env-configured account, the last admin), and removes the account on success. The theme
overrides the whole app's color scheme (`Appearance.setColorScheme`, native headers and tabs
included) and is applied at launch before the first render. What steps 6 and 7 left in memory
is now kept per account in `expo-sqlite/kv-store` (`apps/mobile/src/lib/prefs.ts`,
`stored-state.ts`): the map's basemap and overlays (the Live tab and the flight detail share
them) and the Flights tab's filter and date preset; the keys of removed accounts are dropped
with their flight caches. Notification subscriptions, auto-logging and the opening tab come
with phases 7 and 8.

Done: step 9. `apps/mobile/src/lib/sentry.ts` initializes
Sentry only when the bundle was built with `EXPO_PUBLIC_SENTRY_DSN` (an EAS environment
variable, so local and development runs report nothing), with the channel as its environment.
Events carry the tags `host` and `server_api_version` (the active account's) and
`client_api_level`; the SDK's Expo context adds the update ID, channel and runtime version
itself, and reports an emergency launch (an update that fell back). No flight or location
data: no default PII, console breadcrumbs dropped (core's client warnings and any log can
quote a response), request URLs without their query strings (`sentry-scrub.ts`), and no
navigation integration (route params hold flight ids). A response the strict client can't
read (`ApiShapeError`) is reported with its path and the schema's issues, never the
response, since it's exactly the incompatibility an OTA update must fix. Metro uses
`getSentryExpoConfig`, so each bundle has a debug ID matching its source map: EAS Build
uploads them (`SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` as EAS environment
variables; the `development` profile sets `SENTRY_DISABLE_AUTO_UPLOAD`), and an EAS Update is
followed by `npx sentry-expo-upload-sourcemaps dist` (`apps/mobile/AGENTS.md`). The plugin
takes org and project from those variables rather than `app.config.ts`, so they don't enter
the fingerprint. The Sentry project is `dumm-software-llc/wingbeat-mobile` (React Native),
with "Prevent storing of IP addresses" on; the four variables are set for the `preview` and
`production` EAS environments, and a test event sent with its DSN arrived.

Step 10, in part: the iOS `development` build (EAS `62536b2d`) runs on the user's iPhone,
signed in to staging. The Android build and the Maestro flows are deferred while the app is
iOS only.

Done after step 9, from the first device runs (2026-11-13; the rules they settled are in
`docs/mobile-design-principles.md`):

- **Fixes:** `/` redirects to `/live`; the Live layout accounts for the tab bar and header
  that iOS draws over the screen.
- **Map tools and the day view.** The Live map runs to the top under the status bar. Its
  tools are a column of glass buttons at the bottom left (`map-tools.tsx`), each a SwiftUI
  menu: Layers (a basemap `Picker`, overlay `Toggle`s) on every map, and on Live, Day (the
  newest 30 days with flights, plus "Choose a Date…", a graphical `DatePicker` in a sheet).
  A day maps all its flights as the dashboard's "Map all" does, with a banner to step
  between days. Core gained `dayFlightNumbers` (the web's track-render uses it).
- **End markers and the location sheet.** Numbered ends merge into pills by zoom (core's
  `groupEndMarkers` / `mercatorPixel`, which the web now uses too). Tapping a status card
  flies to the aircraft and opens a native location sheet (core's `locationDetails`, shared
  with the web's location popup): coordinates, rows, Google Maps and MapShare links, and
  copy buttons. `expo-clipboard` is installed for the next native build; without it, the
  buttons share.
- **The flight detail in a native sheet** (`map-sheet.tsx`): the map fills the screen under
  an undismissable sheet with peek, medium and large detents, the track refits above it, the
  Layers button rides on it, and the tab bar hides.
- **Status cards on the float surface:** the tail on a pill in the tracker's color, the
  details on the first line when they fit. (Since 2026-11-17 a SwiftUI glass card; see the
  parity table and `docs/mobile-design-principles.md` 5.)

Done next (2026-11-13): the native-debt cleanup below (Settings, the filter and the
assignment edit are SwiftUI `Form`s; native `Stack.Toolbar` buttons; pull to refresh on
Flights; `EmptyState` on `ContentUnavailableView`), and the native modules for the TestFlight
binary: `react-native-webview`, `expo-file-system`, `expo-sharing`, and `react-native-svg`
(phase 11's QR code and, if Swift Charts can't stack, the stream graph). From the TestFlight
build on, development runs over TestFlight (the user, 2026-11-13: "I'd like to do all future
development over testflight, assuming that's not going to run into any expo free tier
limits"): JS changes ship as `eas update --channel preview` (unlimited on the free plan),
and only a native change takes one of the free plan's 15 iOS builds a month.

Next in the app, in this order (the user, 2026-11-13): the native-debt cleanup ("Feature
parity with the web", "Decided 2026-11-13"); the native modules the coming phases need, so
the TestFlight binary has them (`react-native-webview`, `expo-file-system` and
`expo-sharing` for the duty-log PDF; check the parity list for any other); then step 12's
TestFlight build (below); then plane markers turned to their heading, and ground trails; the
point picker (tap the map for its coordinates, snapping to a track point); and the elevation
tool, all of which ship as OTA updates. For step 12: an
EAS profile `testflight` (`distribution: "store"`, `channel: "preview"`,
`environment: "preview"`), built with `EAS_PROJECT_ROOT=$(realpath ../..) EAS_NO_VCS=1 npx
eas-cli@latest build --profile testflight --platform ios`, then `eas submit`, which needs the
user's Apple sign-in. On that build, check that `expo-clipboard` is linked (Copy replaces the
share buttons), that the source maps uploaded, and the waiting Sentry test error. Build 4 (2026-11-13): Copy
works and its source maps uploaded; a temporary Settings row sent a test error from the first OTA
update, which arrived with its stack resolved by the update's uploaded maps (AGENTS.md), so build
4, OTA updates and Sentry all work end to end. The row is removed. App Store
Connect's EU DSA trader status is unset; it matters only for an App Store release. The App Store
Connect record, which EAS named "Wingbeat (0ea…)" ("Wingbeat" is taken, likely an unreleased
reservation), is renamed "Wingbeat Flight Tracking" (2026-11-13). The name under the icon stays `app.config.ts`'s "Wingbeat".
Build 6 (2026-11-15, on TestFlight): the Wingbeat logo icon and the Time Sensitive
notifications entitlement for gap alerts. Build 5 failed signing: a new entitlement needs
EAS to sync the App ID's capabilities and regenerate the profile, which only an interactive
build with the user's Apple sign-in does. `eas.json`'s submit profiles now carry `ascAppId`,
so `eas submit` no longer needs the sign-in.

Build 7 (2026-11-17, v0.6.1, fingerprint `1e182fbd…`): for Beta App Review. No location or
background-task modules ("Policy and privacy"), no link to the docs site, and the
no-account text points to Add Account; it also carries main's JavaScript since build 6's last
update (the lockup move, "Try the Demo" to the production demo). Built non-interactively
(removing `UIBackgroundModes` changes no capability), source maps uploaded for release
`dev.dummthings.wingbeat@0.1.0+7`, and submitted with `eas submit`. Updates publish from the
tree as is (its fingerprint is build 7's).

Updates on `preview` for build 7 (2026-11-17, before Beta App Review; hold updates during the
review): the lockup became the Flights and Duty tabs' navigation-bar title, off the map, where
it overlapped "Fit all"; switching accounts no longer saves the previous account's instance
name and user onto the new one (the accounts and bootstrap contexts now keep the client and
the bootstrap with the account they were loaded for, since both were stale for the render
before their effects ran); and the status cards became a floating SwiftUI glass card with
centred rows, pinned by touch and hold, with no lockup on the Live tab (group `eb7190bf`). Then,
before the user submitted build 7 for review: push channels and the tracker events' View on Map
and Open MapShare actions (group `92ffcdc0`, the last). The user submitted build 7 to Beta App Review on
2026-11-17, for an external group, with the Test Information filled in ("Try the Demo" and
the demo code `kodiak` in the review notes). No OTA updates until the review is done.
In the end one went out during it (2026-11-18, group `761d4421`): Open Settings shows where to go
when iOS refuses to open it, and the map holds its camera fits while its tab is hidden (both from
Sentry; the first on what was likely App Review's device). An update can't be counted on to
reach a reviewer, who reviews the build as submitted.

Build 8 (2026-11-18, 1.0.0, fingerprint `e7a47ea5…`): the release candidate. The `production`
profile (channel `production`, EAS environment `production`), iPhone only
(`supportsTablet: false`), and the iOS store link on "Update the app". Built non-interactively
from main after #16 and submitted with `--auto-submit-with-profile production`. App Review was
testing build 7 on an iPad, since it was universal. The iPad layouts aren't polished, so the
first release is iPhone only, and iPad support comes later in its own build. Once a version
that supports iPad is on the App Store, later builds can't drop it. OTA updates for build 8
publish to `production`; build 7 (`preview`, `1e182fbd…`) takes none from this tree.

Build 9 (2026-11-25, 1.0.0, fingerprint `dd707b9f…`): the App Store submission. Adds
`associatedDomains` (`applinks:*.wingbeat.dummthings.dev`), so flights' web links open the
app, and carries the per-device push subscriptions (migration 0011). The new capability made
the App Store profile invalid, so it was built interactively with the user's Apple sign-in
(the profile was reused, and EAS updated it) and uploaded with `eas submit --profile
production --latest`. The signed `.ipa` has the entitlement. OTA updates for build 9 need
this fingerprint; build 8 (`e7a47ea5…`) takes none from this tree.

Step 11 (2026-11-16, `demo-tenant`): the demo feed, the demo sign-in and the app's "Try the
Demo" (JavaScript only, so it ships as an update), the seed script, and tests
(`test/demo-feed.test.mjs`, `test/worker-demo.test.mjs`), and the privacy policy
(now the Wingbeat section of `https://dummthings.dev/privacy`). The staging `demo` customer runs this branch at
`demo.staging.wingbeat.dummthings.dev` (hosting repo `customers/demo.json`, seeded and its
history imported 2026-11-16). "Try the Demo" signs in to the production demo
(`demo.wingbeat.dummthings.dev`) on the `production` and `preview` channels, since
TestFlight's external testers go through Beta App Review, and to the staging demo on
development builds (`demoInstance` in `browser-sign-in.ts`). Every demo sign-in makes a session, and the demo's points grow by about 2,000 a day, so
on a demo tenant only the cron prunes hourly (`pruneDemoTenant` in `src/index.ts`, v0.6.1):
flights that ended more than 31 days ago with their points, and the demo user's sessions idle
that long, which keeps the month the history import loads. The relief pilots have no default
duty, so their days show "No duty times recorded"; that's accepted for now.

1. **Scaffold.** `apps/mobile`: Expo Router with native tabs (Live, Flights, Settings) and
   native stack headers, TypeScript, and every native module the plan uses installed with
   its config plugin (`expo-notifications`, `expo-location`, `expo-task-manager`,
   `expo-background-task`, `expo-camera`, `expo-secure-store`, `expo-sqlite`,
   `expo-web-browser`, `expo-updates`, `@expo/ui`, `@maplibre/maplibre-react-native`,
   `@sentry/react-native`). `app.config.ts`: `dev.dummthings.wingbeat`, scheme `wingbeat`,
   owner `dummsoftware`, `runtimeVersion: { policy: 'fingerprint' }`,
   `ITSAppUsesNonExemptEncryption: false`, permission strings. `eas.json` with
   `development`, `preview` and `production` profiles. `eas init` creates the EAS project.
   Done when `tsc`, `expo-doctor` and `expo export` (iOS and Android) pass and
   `expo prebuild` makes both native projects.
2. **The basemap catalog in core.** `BASEMAP_PRESETS` and its client projection move from
   `src/shared/map-controls.ts` to `packages/core/src/basemaps.ts`, and `GET /api/bootstrap`
   gains `basemaps` (the client presets, keyed ones as proxy paths) for the app, which has no
   page to inline them into. Level 1's snapshot gets the field (it's editable until the first
   release). Done when `npm test`, `type-check` and `docs:showcase --check` pass.
3. **Accounts and pairing.** An account list `{ host, token, user }` in
   `expo-secure-store`, one core API client per account (bearer and `X-Wingbeat-App`), a
   `401` marks the account signed out. The "Add account" screen: `expo-camera` scanner,
   the hosted-instance check, `POST /api/app/pair`, and the `wingbeat://` fallback link.
   Jest covers parsing what was scanned and the account store. Where the hosted-instance
   list is published (the hosting repo knows the hosts) is settled at this step.
4. **Version handshake and OTA.** The bootstrap check and its three outcomes (client too old:
   fetch the update and reload, or "Update the app"; server too old; otherwise background
   updates on launch and foreground). The decision is a pure function with Jest tests.
5. **Flight store per account.** `createFlightStore` on `expo-sqlite/kv-store`, keyed by
   host and user, with the cache's format version, refreshed on a foreground timer and on
   return to the foreground. Jest with an in-memory store.
6. **Live.** MapLibre with a style built from the bootstrap's basemaps and overlays, tracker
   positions and in-flight tracks, and the status cards as a native list from core's `live`.
7. **Flights.** The list with day grouping and filters, the flight detail with its track,
   times, labels and assignment, and the assignment edit for admins.
8. **Settings.** Accounts (add, sign out, switch), theme, and "Delete my account"
   (`DELETE /api/me`, with its refusals shown). (A link to the web's settings was planned
   here and dropped: see goal 5.)
9. **Sentry.** Init with the host, API level and update ID as tags and no flight or location
   data; source maps uploaded by EAS Build and EAS Update.
10. **Dev builds and Maestro.** The first `development` builds on an iPhone and an Android
    phone (the user signs in to Apple at the first iOS build), then Maestro flows for pairing,
    Live, flight detail and sign-out.
11. **The `demo` tenant and the privacy policy.** A hosted `demo` customer seeded from the
    showcase sample data with a scripted tracker, a review pairing code that doesn't expire
    and works only there, and the privacy policy on the docs site. How the trackers move and
    how the review code is scoped are settled (see "Store review and privacy requirements").
12. **TestFlight and Android internal distribution.** A `preview` build to TestFlight
    (internal testers first) and to EAS internal distribution for Android, and the first
    `eas update` to the preview channel.

### Feature parity with the web

Audited 2026-11-13 against `app-shell` (6b11aa5a) and the web dashboard, analytics and
Settings (`src/dashboard/`, `src/analytics/`, `src/shared/`). This is goal 5's inventory: every
feature the web has, where the app is with it, and the native element it uses or will use on
each platform (the rules and the usual pairs are in `docs/mobile-design-principles.md`,
section 2). "Core" names what both clients share. A feature whose logic is still in a web
script string moves to core first (phase 11's rule). Status: **Done**, **Partial**, **Queued**
(the next steps, in "Phase 5 progress"), or the phase it's planned in. Update the row when a
feature lands.

MapLibre (`@maplibre/maplibre-react-native`) is the same component on both platforms, so map
layers need no Android counterpart; only the chrome around the map does.

**Live (the dashboard's map)**

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| Tracker positions | Done (circles) | MapLibre layer | same | `live` |
| Plane marker turned to its heading | Done | MapLibre `SymbolLayer` with an image (`Images`), `iconRotate` from the heading | same | heading from the last points (`live`) |
| Each tracker's current or latest flight (the default view), fitted on opening the tab | Done, on the phone: per tracker, where the web shows every flight in progress, else the one newest flight; a takeoff dot in the tracker's color, as the web's | MapLibre `LineLayer`, the camera's `fitBounds` on each visit | same | `live` |
| Ground trails (taxi between flights) | Done | MapLibre `LineLayer`, dashed | same | move the web's trail rule to `live` |
| Status cards | Done (top of the map): stacked, the pinned ones, or else the one that last reported; "All Aircraft" under them expands to every card (and counts the in-flight ones not shown). Touch and hold a card to pin or unpin it (stored per account). A tap opens its location sheet | a floating SwiftUI card (`@expo/ui`): Liquid Glass on iOS 26, a material before; centred rows, a context menu to pin | to do: the SwiftUI card has no Android rendering (was the shared RN component); `@expo/ui` Compose | `live` (`statusCards`; the app's `cardStack`) |
| Location popup (coordinates, details, links, copy) | Done (location sheet) | `BottomSheet` + `Form` + `LabeledContent`, `Link`, Copy (`expo-clipboard`) | universal `BottomSheet` (`ModalBottomSheet`) with `ListItem`s, `Share.share` | `live` (`locationDetails`) |
| Basemap and overlays | Done (Layers menu) | `Menu` with a `Picker` and `Toggle`s | `DropdownMenu` with radio and checkbox items | `basemaps` |
| Map a day's flights ("Map all") | Done, on the phone: "Map all" on the Flights list's day headers opens the day on the map with its flights in the `MapSheet`, arrows to the older and newer day; the Live tab's Day menu and calendar are gone. The legend, stacked at the map's top right (clear of the back button), filters the day by aircraft: tapping an entry hides or shows its flights, on the map and in the sheet's list. The day and a flight are one screen (`flight-map-screen.tsx`), so tapping a flight in the day's sheet swaps the sheet and map to it, with a back button to the day; no tab bar, as on the flight detail | a header button, the map + `MapSheet` (as the flight detail) | the same, with its Android sheet | `dayFlightNumbers`, `groupEndMarkers` |
| Point picker (tap the map, snap to a track point, copy) | Done, on the phone (Live tab: a tap snaps to a track or closes the sheet, a long press picks the exact spot, the map stays live under the sheet and pans the point into view; flight detail: the point takes the MapSheet's place, as a place does in Maps, with a close button back to the flight) | MapLibre `onPress`/`onLongPress`, then the location sheet, or `LocationSections` in the flight detail's MapSheet | the same, with its Android sheet | `live`'s `nearestPointIdx`, `pickedPointDetails` (the web uses them too) |
| Elevation tool (tint by reference elevation, readout) | Done on the Live tab and the flight detail, on the phone | a `raster-dem` source on `pmtiles://` Mapterhorn (as a tile template with `encoding: terrarium`: the archive's metadata names no encoding, and with a `url` MapLibre Native takes it from there only) and a `color-relief` layer, its ramp core's `elevationRampStops` around the reference. Readout: a crosshair mid-view and a pill at the top right (clear of a back button); point elevations from a hidden WebView (pmtiles.js and the browser's WebP decoder; `elevation-reader.tsx`), since Hermes can't decode WebP and MapLibre exposes no elevation query. A tap sets the reference (a track point's altitude when near) | same | `elevation` (decode, tint) |
| Alerts strip (unassigned flights, maintenance due, timer not recorded, duty near its limits) | Screen done (`flights/alerts.tsx`, from the Flights header's bell; an unassigned flight opens the flight, a pilot their duty log; maintenance rows only read); notifications with phase 7 | a `Form` in a modal sheet, opened from a toolbar button, with a badge on the Flights tab | a `ModalBottomSheet` list, a `Badge` on the tab | `alerts` (`computeAlerts`), on the phone; their notifications come from the Worker running the same core code (see "Decided 2026-11-13") |
| Refresh now, "updated n min ago" | Done (pull to refresh; "Updated n min ago" above the Flights list; a second poll 15 s after a new fix whose place name was pending, as the web's) | `RefreshControl` on the Flights list; the age in the status bar | `RefreshControl` | `nextLivePoll` |
| Hover a flight to highlight its track | n/a on touch | tapping a track selects its flight (opens its sheet) | same | — |

**Flights**

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| List grouped by month and operator day | Done | RN `SectionList` with sticky month headings over day headings (kept: virtualized, dense custom rows) | same | `time`, `flights.ts` |
| Filters: aircraft, pilots, trackers | Done | a `Form` of `Toggle` rows (`ToggleSection`) | `Checkbox` `ListItem`s | `filters` |
| Filters: from and to dates | Done (the presets, and Custom with From and To `DatePicker`s) | the presets in a `Picker`, plus two compact `DatePicker`s | `SingleChoiceSegmentedButtonRow` or radio rows, the Material date-range picker | `filters`, `time` |
| Months; collapse a month or a day; "Show recent" | Done (2026-12-01): flights are grouped by month (sticky headings with the flights and hours), then by day, on the web's sidebar too. A tap on a month's or a day's heading opens or closes it; the newest three days and their months open the first time the list shows them ("I need only the most recent three days expanded by default", the user), the rest start closed, and everything is open while filtered (core's `flight-list`), starting over for another account. The web's "Show recent" ("Map Current Flights") is the Live tab's default view | tap the heading, an SVG chevron (RN `SectionList`, drawn as a plain iOS list: design principles, 1) | same | `flight-list` (`withDaysShown`, `withMonthOpen`, `withDayOpen`, `isMonthOpen`, `isDayOpen`, `monthTitle`, `monthSummary`), `filters` (`isFilterSet`) |
| Map a day from the list | Done (see "Map all" under Live) | a "Map all" button on the day header | same | `dayMap` |
| Flight detail (track, times, labels, assignment, remarks) | Done | the map + `MapSheet` (`BottomSheet` with detents, a `Form`) | persistent sheet: open (design principles, section 3) | `flight-edits` |
| Assignment edit (admins) | Done | a `Form` with `Picker`s (`menu` style: `navigationLink` needs a SwiftUI navigation stack) | `ExposedDropdownMenuBox` | `corrections` (`flightAssignmentRequest`) |
| Edit times, origin and destination, Part 91 ("Operated under"), pay, remark | Done (admins: Edit in a flight's detail opens the flight form, `duty/flight.tsx` with `id`, filled by `flightFormFieldsOf`, the target from `flightFormTarget`; a tracked flight's corrected fields say the tracker's values under them, `trackerNotes`; a 409 offers Reload). A flight in progress opens the assignment edit instead | a `Form`: compact `DatePicker`s (date, hour and minute) read in the operator's zone, a `TextField` for origin and destination that takes any text, with the named points matching it as `Button` rows under it (`placeSuggestions`; there are too many named points for a `Picker`), `TextField`s | `ListItem`s that open the Material date and time pickers, `ExposedDropdownMenuBox`, `TextField` (with the matches in its dropdown) | `flight-edits` (`flightFormTimes`, …), `corrections` |
| Remove and restore, revert to tracker, delete a manual flight | Done (Restore 2026-11-29: an admin's Show Removed Flights in the Flights filter, the web flight editor's Show removed, lists them with a Removed chip, and tapping one opens its form with Restore to Log): Remove from Log, Revert to Tracker and Delete Flight under the flight form, each confirmed by an `Alert`; the flight's screen closes when it leaves the list | destructive `Button`s, `ConfirmationDialog` | `AlertDialog` | `corrections` |
| Add a manual flight | Done, from the Duty tab, where the web's duty log reaches it through Edit flights (admins: the header's + menu, or Add Flight on This Day in the day form; `duty/flight.tsx`, fields in `flight-form-fields.tsx`, choices in `flight-form.ts`), on the day for the duty log's pilot; origin and destination any text, suggesting the named points that match what's typed, as the web's field with its suggestions | the flight `Form` in a modal sheet, from a toolbar `+` `Menu` | `FloatingActionButton` | `flight-edits`, `corrections` (`readFlightForm`, `flightSaveRequest`) |
| Bulk edit ("Edit flights") | Done (admins: Select in the Flights header; `flight-selection.tsx`): rows get check circles, a bar above the days counts them and selects or deselects every listed flight, and the header's Edit Flights menu sets the aircraft or pilot (Unknown or an active one), Part 91 or 135, Remove from Log (asked first) or Restore to Log, as the web editor's selection bar. It selects among the Flights filter's flights (Show Removed Flights lists the removed ones); a flight in progress can't be selected, as the web's editor lists completed flights only. The web editor's corrections that apply to no flight aren't listed in the app | the list's Select mode, check circles, the actions in a header `Menu` with submenus (the tab bar stays, so no bottom toolbar) | long-press to select, a contextual top bar | `corrections` (`bulkAssignChoices`, `bulkFlagActions`, `BULK_FLAGS`, `bulkRemoveQuestion`) |
| Edit history | Done, as the web: its forms' "Last changed by …" line (see Edit conflict; the flight form, the day form, the default duty and the duty methods). The web lists no record's whole history, so the app doesn't either | the line under the form's remark or note | same | `edit-history` (`lastEditText`) |
| Edit conflict (409) | Done (the flight form and the day form; 2026-11-29): a save sends `base_history_id`, and a 409, or a newer change in the record's history when the form opens, shows an `Alert` whose only way on is Reload, as the web's has no "save anyway" (decided 2026-11-29). Under the remark or note, "Last changed by …" | an `Alert` with Reload | the same (`AlertDialog`) | `corrections` (`base_history_id`), `edit-history` (`flightHistoryRef`, `dutyDayHistoryRef`, `lastEditText`) |

**Duty log** (phase 6)

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| Month view, totals and limits | Done (the Duty tab, or Settings → Duty Log while the tab is hidden: the pilot from the header's menu, else the user's own `users.pilot_id`) | dense RN rows like the flight list (days newest first as sticky headings, a flight opens its map), a bar per limit, Upcoming in the current month | the same RN views | `duty` (`computeDutyData`), app `duty.ts` |
| Plan or edit a day (duty or rest, start and end, through, note, use the default) | Done (admins: a day's heading, an Upcoming row or the header's +; `duty/day.tsx`, fields in `duty-day-form.tsx`; a 409 offers Reload) | a `Form` with a segmented `Picker`, `DatePicker`s (`hourAndMinute`), `Toggle`s for Through and Duty Times (on: the default's times) | `SingleChoiceSegmentedButtonRow`, the Material time picker, `Switch` | `duty`, the duty request schemas |
| Default duty, duty methods history | Done (the methods: Settings → Duty Limits, `settings/duty-method.tsx`; the pilot's default duty: the line under the month, Change or Set for admins, opens `duty/default.tsx`, the dated entries with Edit and Remove and a form for one; a 409 offers Reload) | a `Form`: rows with a `ContextMenu` and `SwipeActions`, a `DatePicker`, a Duty Times `Toggle` with `hourAndMinute` `DatePicker`s | `ListItem`s | `duty` (`defaultDutyFields`, `defaultDutyRequest`, `defaultDutyLine`, the questions), the web's form uses them |
| PDF export | Done (the header's Export PDF menu: the web's presets, and Custom… for any From and To months, `duty/export.tsx`; a hidden WebView compiles it, see "Decided 2026-11-13") | `ShareLink` (share sheet) for the file | `Share.share` | the Typst template |
| Role-based first tab | Done (no Settings override yet) | `/` redirects to Duty for a user linked to a pilot, else Live | same | `users.pilot_id`, kept on the stored account from bootstrap's `me` |

**Maintenance** (the web's aircraft info; phase 11)

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| Items and their due status, by hours or months | Done (the aircraft page's Maintenance Schedule section: a status dot in the web's colours, the badge and the due label; no `Gauge` yet) | a `List` with a status chip (the meanings of the web's `status.ts`), a `Gauge` for hours left | `ListItem`, `LinearProgressIndicator` | `maintenance` |
| Meter readings (hobbs, tach) | Done (`settings/meter-reading.tsx`) | a `Form`: decimal `TextField`, `DatePicker` | `TextField`, the date picker | `maintenance` (`estimatedMeter`) |
| Add, edit and delete an item | Done (admins: a tap opens `settings/maintenance-item.tsx`, a modal; touch and hold or swipe to delete; Add Maintenance Item at the section's end) | a `Form` in a sheet; `SwipeActions` to delete | a long-press menu | `maintenance` |

**Analytics** (phase 11; decided 2026-11-30: a page under Settings, not a tab)

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| Heatmaps (time, stops; weighting) | Done (`settings/analytics-map.tsx`, the Analytics page's Heatmaps row: LiveMap with the four layers in its `layers` slot and `regions`; a Heatmaps tool toggles them and picks Time or Stops, the endpoint heat on to start; the toolbar's filter button) | MapLibre `HeatmapLayer`, a Layers-style menu for the mode | the same, `DropdownMenu` | `map-features` (`endpointHeatFeatures`, `routeHeatFeature`, `flightLineFeatures`, `regionBoundFeatures`; the web's layers use them too) |
| Stream graph (interval, scale, home base) | Done (`settings/analytics-stream.tsx`, the Analytics page's Stream Graph row: Mode, Scale and Interval pickers and a Toggle named for the home base, hidden without one; `lib/stream-chart.tsx` draws core's bands, ticks and legend, and a tap shows that bucket's values, as the web's hover tooltip; the toolbar's filter button) | `react-native-svg` (`@expo/ui`'s `Chart` takes one series and can't stack areas) | the same drawing | `streamgraph` (`streamGraph`, `streamColors`, `streamHomeBaseLabel`, `streamBandPaths`, `streamYTicks`, `streamXTicks`, `streamBucketAt`, `streamBucketValues`; over `analytics`' buckets; the web's SVG uses them too) |
| Accounting (monthly hours and stops by region), overall totals | Done (`settings/analytics.tsx`: an Overall section, then a Months section, each month a `DisclosureGroup` opening to its regions, one at a time as the web's selected month) | `List` / `Grid` | `LazyColumn` | `accounting` |
| Region info popup | Done (the heatmap map: a tap inside a region, while the outlines are shown, shows its name in a pill at the top, `MapPill`, which the elevation readout uses too; core's `findRegion`, so a home base wins where regions overlap) | the location sheet's pattern | same | `regions` |
| The shared filter section | Done (Analytics reads the Flights tab's filter, as the web's two pages share theirs; its toolbar button opens the same sheet, `settings/filters.tsx`) | the Flights filter `Form` | same | `filters` |

**Settings** (phase 11's layout, in "Phases" item 11: the web's groups, pages and order; a
page the app hasn't built is hidden)

| Feature | App | iOS | Android | Core / notes |
|---|---|---|---|---|
| *Accounts (app only, at the top)* | | | | |
| Accounts: switch, add, sign out | Done | a `Form`; a context menu instead of touch-and-hold | `ListItem`s, a long-press `DropdownMenu` | `api/me` |
| *This Device* | | | | |
| Appearance: theme | Done | a segmented `Picker` | `SingleChoiceSegmentedButtonRow` | — |
| Appearance: Show Duty (in the tab bar, per account on this phone) | Done (was "Show Duty in Tab Bar" in the account's section; under Appearance since step 2, as a setting kept on the phone) | `Toggle` | `Switch` `ListItem` | `duty-tab.ts` |
| Appearance: map colors (per basemap) | Done (step 7: a Map Colors section on Appearance for the active account, one `DisclosureGroup` per raster basemap with Saturation, Contrast and Brightness sliders (0–200%, step 5) and Reset to Default; kept on the phone per account (prefs' `map-colors`) and drawn by every `LiveMap` as a slider moves; core's map-style decides the channels, range, parsing and changes (`MAP_COLOR_CHANNELS`, `parseMapColors`, `mapColorOf`, `withMapColor`, `isColorCorrected`, `colorCorrectedBasemaps`, `basemapColor`, `mapColorsAbout`), and the web's localStorage storage uses them) | `Form`, `Slider` | `ListItem`s | `map-style` |
| Storage: clear the flight cache | Done ("Clear Flight Cache", with a confirmation, then a full download; on the Storage page since step 2) | a destructive `Button`, `Alert` | same | `flight-cache.ts`, the flight store's `clearCache` |
| Push Notifications (this device's subscriptions) | Done (per tracker and event, Alerts, and which events are Time Sensitive; Android channels and the tracker events' actions, 2026-11-17; was Settings → Notifications, renamed and moved under This Device in step 2, route `settings/push`) | a `Form` of `Toggle`s | `Switch` `ListItem`s | phase 7's routes |
| *Your Account* | | | | |
| Account → Devices (rename, sign out) | Done (step 3: tap or swipe right to rename in an `Alert.prompt`, which is iOS only (Android: the `AlertDialog` here); touch and hold, or swipe left, to sign out; this phone's own row signs the account out of the phone; rows from core's `deviceLabel` / `deviceDetail` / `deviceRenameRequest`, which the web uses too) | a `List` with `SwipeActions` and a context menu; an `Alert` with a text field to rename | a long-press menu, an `AlertDialog` with a `TextField` | `api/me` |
| Account → Email addresses | Done (step 3, when the instance sends email: remove by context menu or swipe, pending links with their expiry, a field and Verify Email; core's `emailAddRequest` / `pendingEmailDetail`, shared with the web) | `Form` | same | `api/me` |
| Account → Sign out, Delete account | Done (on the Account page since step 2, with the web's wording of what stays; Sign Out is also the Accounts list's context menu) | a destructive `Button`, `Alert` | `AlertDialog` | `DELETE /api/me` |
| Duty log | Done (Settings → Duty Log under Your Account, shown only while the Duty tab is hidden: the tab is its home otherwise) | a row pushing the Duty tab's screens | same | — |
| *The instance (under its name)* | | | | |
| Get Started\* (setup checklist; shown until it has nothing left) | Done (step 4: listed first under the instance, for an admin, while a required step is left and it isn't hidden; each step tagged Done, To Do or Optional, a tap opening its page or add form (regions and named points: Map Content, since step 5); Hide Checklist, and General's Show Setup Checklist. The steps are core's `setupSteps`, which the web uses too) | a `List` with tags | same | `settings/get-started` |
| General\* (name, timezone with its warning, default map view) | Done (step 4: the name, the timezone as a region menu then a city menu from a committed IANA list (`lib/timezones.ts`, since Hermes may lack `Intl.supportedValuesOf`), and the default map's latitude, longitude and zoom as text; Save asks first when a new timezone moves duty records, and the footer says why it can't save; core's `generalSettingsRequest` / `generalSettingsProblem`, with the server's ranges (`SETTING_NUMBER_RANGES`, now in core), which the web uses too. Step 7 added Set from Map: a button under the map view's fields opens `settings/map-view.tsx`, a map with a crosshair and the view read out, whose Use This View fills the fields for Save (core's `mapViewPickerStart`, `mapViewFields`, `mapViewReadout`, `MAP_VIEW_PICKER_ZOOM`, `MAP_VIEW_PICKER_ABOUT`, `MAP_VIEW_PICKED`, which the web's picker uses too) | `Form`, `Picker`; the map view from a map | `ListItem`s, `ExposedDropdownMenuBox` | `settings/general` |
| Aircraft (add, edit, hobbs and tach) | Done (step 3: bootstrap’s aircraft as tail – name with a Hidden tag, reloaded after each change; a tap opens the aircraft’s page for everyone (name, Shown, each meter’s reading, estimate and correction factor), where an admin renames it, switches Shown, edits a correction factor (`Alert.prompt`, iOS only) and sets or updates a reading in a modal (taken at, in the operator’s timezone), which proposes a correction factor after 2 flight hours as the web does; + adds one; touch and hold or swipe to Hide/Show; core’s `aircraftLabel` / `aircraftAddRequest` / `aircraftNameInput` and maintenance’s `meterReadingInput` / `correctionFactorInput` / `meterReadingRequest` / `correctionProposal`, which the web uses too. The maintenance schedule is on the same page, from step 6: see Maintenance) | a `List` of rows, each pushing a `Form` | `ListItem` screens | the settings request schemas |
| Pilots | Done (step 3: bootstrap’s pilots with today’s default duty and a Hidden tag, reloaded after each change; an admin’s tap opens the pilot’s page (name, Shown, a Duty Log link) and + adds one; touch and hold or swipe for the duty log or Hide/Show; everyone else’s tap opens the duty log; core’s `pilotDetail` / `pilotNameRequest`, which the web uses too) | a `List` of rows, each pushing a `Form` | `ListItem` screens | the settings request schemas |
| Trackers (add, edit, test a feed) | Done (step 3: bootstrap’s trackers with type · aircraft · pilot and a Paused tag, reloaded after each change; an admin’s tap opens the tracker’s page (name, feed URL, access code, assignments, Active, Delete), whose Save offers a new assignment to the tracker’s flights without one, and + adds one (with Test Feed, asking first when an assignment is left at none); touch and hold or swipe to Pause/Resume or Delete, and touch and hold (or the tracker’s page) for Import History, a modal that imports a month at a time and then labels the flights, with a live status line, clearing the flight cache when it added positions and stopping when it’s closed; core’s `trackerDetail` / `trackerAssignable` / `trackerUpdateRequest` / `trackerAssignmentsAdded` / `applyAssignmentOffer`, the add form’s and Test Feed’s, and the import’s `trackerImportWarning` / `runTrackerImport`, which the web uses too) | same | same | the settings request schemas |
| Users\* and invites (with the "Add phone" QR code) | Done (step 4: the users and the open invites, each list loaded on its own and again when the page is shown; a user's page designates their pilot (saved as it's picked), edits their email addresses (`lib/email-section.tsx`, shared with the Account page) and removes them; + is the invite form (a modal: name, email when the instance sends email, role), which becomes the link; an invite's tap shows its link, and touch and hold or swipe revokes it. A link (`settings/link`) is its QR code (`lib/qr-code.tsx`: `toqr` and react-native-svg in an `RNHostView`), Copy and Share. Account → Devices has Add Phone, the web's Get link, on the same page. Core's `userDetail` / `userPilotChoices` / `userDeletable` / `inviteDetail` / `inviteRequest` / `inviteLinkTitle`, which the web uses too) | a `Form`; the QR code in a sheet, `ShareLink` | same | — |
| Duty Limits\* (the §135.267 method, from a date) | Done (step 4: the dated entries newest first, each as when it applies and its method, reloaded when the page is shown; a tap edits one and + adds one in a modal (the method and Effective From), which asks before replacing another entry with that date; touch and hold or swipe removes one; writes send the list's history id, and a conflict, from a 409 or the history on opening, offers Reload. Core's `dutyMethodFields` / `dutyMethodRequest` / `dutyMethodReplaceQuestion` / `dutyMethodRemoveQuestion` and duty's dated-list `dutyDatedWhen` / `dutyDatedReplaceQuestion` / `dutyDatedRemoveQuestion`, which the web's Duty limits page and default-duty form use too) | `Form`, `Picker`, `DatePicker` | `ListItem`s | `duty` |
| Notifications\* (signal-gap alerts, Pushover, webhook targets) | Done (step 4: the alert and stop times as whole minutes, whose Save says why it can't save; Pushover's application token; the targets with their kind, events and last delivery (and its error), reloaded when the page is shown; touch and hold to disable, enable or delete one, or swipe to delete; + is the add form (a modal: type, URL or user key, label, events). Core's `gapAlertRequest` / `pushoverTokenRequest` / `webhookTitle` / `webhookDetail` / `webhookCreateRequest` / `webhookToggleRequest` / `webhookDeleteQuestion`, which the web uses too) | `Form`, number `TextField`s | same | `api/webhooks` |
| Map Content\*: basemaps, overlays | Done (step 5: the basemaps, hidden ones too, in display order, as label and Vector or Raster with a Hidden tag, and the overlays with whether they start on and their basemap overrides, each list reloaded when the page is shown; a tap edits a row and Add Basemap or Add Overlay adds one, in a modal (the label, URL, attribution and max native zoom, `lib/tile-layer-form.tsx`, with Look Up Details for a raster layer; a basemap's kind when adding; an overlay's On by Default and Default, On or Off per basemap); touch and hold a basemap to move it up or down, hide, show or delete it, an overlay to delete it, or swipe to delete either; every change reloads the bootstrap, so the maps redraw. Core's `basemapRequest` / `basemapMoveRequest` / `basemapKindName` / `tileLayerFields` / `tileLayerDeleteQuestion` / `overlayDetail` / `overlayBasemapChoice` / `overlayBasemapDefaults` / `overlayRequest` / `tileLookupResult`, which the web uses too) | `Form` | same | `basemaps` |
| Map Content\*: named points | Done (step 5: Map Content's Places section opens Named Points, a full-screen map of the points (GET /api/named-points) as dots, the selected one's radius dotted around it (Show Every Radius, a map tool, draws each one's), under a `MapSheet` that lists them by name with their radius; a tap on a row or a dot selects one, and the sheet edits its name and radius (Save in its header) or deletes it; from the list, a tap elsewhere on the map places a new point there, which the sheet names and adds (another tap moves it, keeping what's typed), and from a saved point it goes back to the list. Import and export GeoJSON stay on the web. Core's `namedPointsList` / `namedPointDetail` / `namedPointsCount` / `namedPointFields` / `namedPointRequest` / `namedPointCreateRequest` / `namedPointDeleteQuestion` / `NAMED_POINTS_ABOUT`, regions' `NAMED_POINT_DEFAULT_KM` (the Worker's geocoding too) and map-layers' `MAP_EDITOR_SELECTED` / `MAP_EDITOR_ADDING`; the web uses the list, the fields, the requests, the delete question, the About text and the colors) | a list, and the map with `MapSheet` (pick a point on the map) | the same, with the Android sheet | `regions` |
| Map Content\*: regions (the map editor) | Done (step 5: Map Content's Places section opens Regions, a full-screen map of the regions (GET /api/regions) under a `MapSheet` that lists them by name (a home base tagged, and its corners; a MultiPolygon or a Polygon with holes can't be changed here); a tap on a row or inside a region selects it, and the sheet renames or deletes it while the map shows its corners (shared ones orange) and each edge's middle. Taps where the web drags: a tap on a corner picks it and the next tap moves it there, or onto another corner to join them; a tap on an edge's middle adds a corner there; a picked corner is deleted from its region, or from every region that shares it. Draw Region places a new region's corners a tap at a time, reusing a corner tapped near, until the first one again or Done. Changes stay on the phone until Save, which writes every changed region, and leaving the page saves them too (asking to discard them when they can't be). Import and export GeoJSON stay on the web. Core's `RegionTopology` (`@wingbeat/core/region-editor`: shared corners, insert, move, join, delete, draw, and Save's writes), `regionDetail` / `regionsCount` / `regionDeleteQuestion` / `REGION_DRAW_HINT` / `REGION_SHARED_HINT` / `REGION_NOT_EDITABLE` and settings' `REGIONS_ABOUT`, which the web's editor and Map content page use too) | a list, and the map with `MapSheet`; taps, not drags | the same, with the Android sheet | `regions`, `region-editor` |
| Export Flights | Done (step 7: the instance's last settings row, for everyone as on the web; a modal with Format (CSV or JSON) and optional From and To dates, whose Export writes the file to the cache and opens the share sheet; core's `flightExportFile` (the web's checks, the CSV's byte-order mark, the file's name and type) and `FLIGHT_EXPORT_ABOUT` / `FLIGHT_EXPORT_FORM_HINT`, which the web uses too) | a `Form`; the file to the share sheet (`expo-sharing`) | same | `flight-export` |
| Documentation link | Removed (v0.6.1): every docs page's logo leads to the home page and its pricing, which the app mustn't link to (guideline 3.1.1, see above). Return it with docs pages that can't reach pricing | — | — | `docs` (`docsHref`, the web's) |

\* admin only. Rows push a page on the Settings stack; the web's ⋯ row menus are a context
menu on touch-and-hold plus swipe actions, and a tap opens the row's edit page.

**Decided 2026-11-13:**

- **Duty-log PDF: compiled in a hidden WebView in the app.** The app doesn't open the web
  (each phone would add a browser session to Devices), and Typst's WASM doesn't run in
  Hermes. The web loads typst.ts and its WASM from jsdelivr with no session, so a hidden
  `react-native-webview` can do the same. The code that writes the Typst source (a script
  string in `src/shared/pilot-duty.ts`) moves to core first, the web switches to it in the
  same change, and the app passes the source in from its own duty data. Done 2026-11-14:
  `@wingbeat/core/duty-pdf` (`dutyLogTypstSource`, `dutyLogPdfName`, and the compiler's and
  font's URLs), byte-for-byte the old builder's output. The app's side is
  `apps/mobile/src/lib/duty-pdf.tsx`, from the Duty tab's Export PDF menu (the web's presets,
  and Custom… for any months, `duty/export.tsx`). The WebView only
  compiles, and returns the PDF's bytes, which the app writes to a file and shares
  (`expo-file-system`, `expo-sharing`). Those three native modules go into the TestFlight
  binary (step 12), so phase 6 ships as an OTA update.
- **Alerts: one computation, in core, for the app, the web and the Worker.** Today alerts
  (unassigned flights, maintenance due, timer not recorded, duty near its limits) are
  computed only in the web page, by core's `computeAlerts`, and notify no one. The Worker's
  notifications are tracker events (takeoff, landing, gaps; `src/notifications.ts`).
  - **An alerts screen in the app** computes them on the phone with `computeAlerts`, as the
    web does. It's cheap and can come any time; it's no longer tied to phase 10. Done
    2026-11-15: the page's `AlertLists` were already core's (`flightStore.getAll()` and the
    bootstrap's lists), so only the rows' words moved to core (`alertText`).
  - **Alert notifications come from the Worker, not the client.** A notification raised on
    the phone fires only while the app runs, and the app doesn't rely on background fetch
    (see "Data and sync"). A Worker cron calls the **same** `computeAlerts` and `sortAlerts`
    from `@wingbeat/core/alerts`, with no second implementation of any rule. Whatever the
    Worker needs that is still page-only (how the page assembles `AlertLists` from the flight
    store, corrections, aircraft, pilots and trackers; the maintenance and duty inputs) moves
    to core first, and the web switches to it in the same change, so the web, the app and the
    Worker read the same rules from one place. The Worker builds its inputs from D1 with the
    same core functions the clients apply (`applyFlightEdits`, …). Who gets which alert and
    how often (a digest, or when one becomes due) is settled with phase 7's push, which
    delivers them; a test runs one fixture through the page bundle's and the Worker's paths
    and checks they produce the same alerts.
- **Native debt before TestFlight** (design principles, section 7): the hand-built grouped
  lists (`choice-list.tsx`, used by Settings, the filter sheet and the assignment edit) become
  `Form`s, `HeaderButton` becomes native bar buttons, the flight list gets pull to refresh,
  and empty states use `ContentUnavailableView`. Moving screens' direct SwiftUI imports
  behind shared components with Android twins waits for Android.

**Open:** Android's persistent sheet (design principles, section 3), decided when Android
starts.

## Rollout and risk to the web dashboard

Phases 1, 2, 4, 6 and 8 change code the web dashboard runs, and the dashboard is what operators
use every day. The app can slip. The dashboard can't break. So:

- **Staging first, for each web-touching deploy.** It goes to staging
  (`wrangler deploy --env staging`, serving `seahawkair.staging.wingbeat.dummthings.dev`) and
  is used there for a few days, dashboard, analytics, duty log and PDF export, before prod.
  That's part of the done criteria for phases 1, 2, 4, 6 and 8.
- **Small deploys.** Phase 1 is a sequence of small deploys (see "How the web consumes it",
  step 4), each with the API route group that goes with it, never one big switch-over.
  Phase 4's auth middleware ships alone. A regression then points at one change, and
  reverting it is one deploy.
- **Failures surface at build time, not in the browser.** The core bundle is a Text module
  (a missing bundle fails the deploy). The security-headers test checks it's in the page
  with the nonce. The shipped bundle has a `node:vm` smoke test.
- **Changes that don't change behavior come first.** The web's schema parsing starts
  warn-only, request validation strips rather than rejects, the flight-store cache keeps its
  key and format, and the matcher starts `off`, then `shadow`.
- **Duty logic is compliance logic.** When `duty` moves to core (phase 1, last), the full
  `npm test` duty spec runs against the TypeScript and against the shipped bundle. The web
  duty-log render and PDF export on staging (Seahawk Air's real data) are compared before and after, because a
  drift there is a §135.267 bug, not a visual one.

## Phases

The order follows "Why this shape and this order": first the web work, which pays off without
the app; then the app, with a probe in parallel to prove passive matching, the one goal that
needs native code. Until 2026-11-08 the app's phases waited on the probe (a gate after phase
3). That gate is gone: the app is wanted with or without passive matching, so only phase 8
waits on the probe. Phase 2 is deferred while Pushover works. Phase numbers are kept as they
were, so references elsewhere in this doc stay valid.

**Web work and the probe (phases 1–3; 1 is done, 2 is deferred):**

0. **Accounts.** Create the Expo org and EAS project, and register the bundle ID on the
   individual Apple account (the probe's internal builds need both). Request the D-U-N-S
   number now, since it's free and slow. The App Store record, the Apple organization
   conversion and the Play organization account follow when they're needed (phase 7 and
   phase 9). None of it is urgent any more.
1. **Web refactor and core extraction (web only):**
   - **Foundation:** workspaces (`packages/core` only; `apps/mobile` keeps its own
     lockfile), the browser bundle as a Text module built by Wrangler's `[build] command`
     (here and in the hosting repo's generated config), the nonce test, the theme tokens.
   - **All non-UI client logic to core**, in the step order under "How the web consumes it":
     `time`, `flight-edits`, `flight-store`, `duty` (with the before/after duty-log, alert
     and PDF comparison on staging), `corrections` / `edit-history` / `filters`, `live` /
     `maintenance` / `alerts`, then `regions` (merged with `src/geo.ts`) / `accounting` /
     `analytics`, then `elevation`. Tests for everything that had none.
   - **Every route the web calls** gets schemas, request validation, response-shape tests
     and the core client, route group by route group with the module that uses it. The web
     parses warn-only at first.
   - **The operator's timezone everywhere** (see "Times and the operator's timezone"): zone
     abbreviations on times, operator days for grouping, filters, alerts, maintenance and
     analytics, date and time inputs read in the operator's zone, the device-time scan test,
     and the Settings warning before changing the timezone once duty records exist.
   - Done when every step has been used on staging with no regressions, `npm test` passes
     (including the scan test), `docs:showcase --check` is clean, and the harness only tests
     what's still a script string (the PDF builder, flight-edits' chips) plus the bundle's
     smoke test. Worth doing even if the app never ships. Phases 2 and 3 don't
     wait for it.
2. **Deferred (2026-11-08): Web Push in the dashboard; retire Pushover** (Decision 4, step
   1). Pushover works, so this waits until it doesn't, or until a self-hoster wants push
   without the app. As planned: `push_subscriptions`
   and `push_devices` (one migration), per-instance VAPID keys in `settings`, Web Push sending
   with WebCrypto (tested against the RFC 8291 vector), `/sw.js` and the web app manifest,
   Settings → Notifications for every user, delivery in `dispatchNotifications()` ahead of
   its no-webhooks early return and isolated from the webhook and Pushover sends. Move the
   operators you host off Pushover, then hide the Pushover target type. Staging first, on a
   desktop browser, Android Chrome, and an iPhone with the dashboard on its Home Screen.
3. **Beacon probe** (Decision 5, "Before building it: the beacon probe"). The presence module
   in a minimal internal build, iBeacons in two or three aircraft, two or three weeks of real
   flying, and the analysis script. **Ends in the go/no-go decision for phase 8 only.** No
   server change. Runs alongside phases 4–7; it needs phase 0's accounts, the beacons and
   the pilots.

**The app (phases 4–7 start now; phase 8 only after a go):**

4. **API for the app:** bearer sessions with `401` responses (the middleware in its own
   deploy first), `/api/app/pair`, schemas for the app-only routes and their response-shape
   tests, the first compat snapshot (of every route the app calls), `api_version` / `min_client_level` in
   bootstrap, the `X-Wingbeat-App` header and `sessions.app_version` (one migration),
   `DELETE /api/me` (with the web button). The web client's schema parsing goes strict once
   phase 1's warn-only releases have logged no mismatches, if it hasn't already.
5. **App shell:** Expo project in `apps/mobile` (the probe's app if it exists by then,
   otherwise a new one the probe's presence module joins) with
   every planned Expo native module installed up front (see "Versions and compatibility"),
   Sentry, the in-app QR scanner and pairing (hosted instances only), Live and Flights
   screens with MapLibre and the shared basemap catalog and a flight store per account, the
   version handshake with forced OTA updates, account deletion, Maestro flows, TestFlight and
   EAS internal distribution for Android. Set up the `demo` tenant and write the privacy
   policy here, since TestFlight external testing already goes through review.
6. **Duty log in the app:** the app's duty log on `@wingbeat/core/duty` (extracted in phase
   1), and the role-based first tab (`users.pilot_id`).
7. **App push and the first App Store release** (Decision 4, step 2): `EXPO_ACCESS_TOKEN` on
   hosted instances, `push_subscriptions` and `push_devices` (one migration, since phase 2
   is deferred), `POST /api/me/push-devices`, subscriptions in the app, Expo delivery in
   `dispatchNotifications()` (ahead of its no-webhooks early return, isolated from the
   webhook and Pushover sends) and receipt checks, channels, categories, Time Sensitive gap alerts and deep links. Alert notifications (maintenance due, duty near its limits, …) from a Worker cron that calls core's `computeAlerts`, the same code the web and the app run (see "Feature parity with the web", "Decided 2026-11-13"). First App Store
   release (iOS, individual account). Android goes to Play once it's been tested on a device (the
   Play account and app record exist, see Decision 1); until then it stays on EAS internal
   distribution. Then move the operators you
   host off Pushover and retire it (see "Retiring Pushover").
   **Status (2026-11-17):** everything up to the release is built: app push for tracker events
   and alerts (hourly), subscriptions, Time Sensitive, deep links, Android channels and the
   tracker events' actions. Left: an alert and a gap push seen on a device, the first App
   Store release (after Beta App Review), then moving operators off Pushover.
8. **Passive matching** (a planned native release): the presence module from the probe
   (CoreLocation on iOS, AltBeacon on Android), location fixes around beacons, the offline
   event queue and `POST /api/presence/events`, `trackers.current_*` and stamping from them
   (with the NULL-is-unchanged poller test), the matcher (the probe's rule functions,
   re-evaluated as evidence arrives, clearing on contrary evidence) behind the `auto_assign`
   setting (`off` by default, then weeks of `shadow` with `matcher_log` per hosted operator
   before `on`), beacon minors in aircraft settings, updated privacy labels and the Play
   background-location declaration. Fixed-pilot and fixed-aircraft trackers (beacons only)
   work before matching for trackers with neither (location, or beacons by elimination).

**When the first self-hoster asks:**

9. **Self-hosted support** (needs the Apple organization conversion and the Play account):
   the push relay (Decision 4, step 3) with the instance registry and hostname check, the OTA
   update that moves hosted devices onto it, the $10 non-consumable on both stores, `expo-iap`
   in the app (a native release), purchase verification and refund handling in the relay, the
   paywall when pairing with a self-hosted instance, Restore Purchases, Small Business Program
   enrollment.

**Later:**

10. Two pilots aboard and "Did you fly?" prompts, Live Activities (APNs from wherever the Expo
    token is held), self-hosted PMTiles basemaps, FAA sectionals and offline regions, and the web moving to MapLibre if it's worth it
    by then. (The app's alerts screen moved out of this phase on 2026-11-13: it can come any
    time, and alert notifications come with phase 7.)
    - **Beacon battery checks** (asked 2026-12-04): the phone reads each aircraft beacon's
      battery and alerts locally when it's low; nothing goes to the server. CLMonitor only
      gives the iBeacon identity, and iOS hides iBeacon frames from CoreBluetooth, so the
      battery comes from another frame the beacon broadcasts, read with a CoreBluetooth scan
      while the app is in the foreground (enough for something that changes over months; a
      background scan would need the `bluetooth-central` mode). Decided 2026-12-04: the
      **DX-Smart DeviceInfo frame**, which carries both the beacon's ID and its battery level,
      so it ties the reading to a beacon without a pairing step (the beacons broadcast iBeacon
      plus DeviceInfo; TLM is off). The ID-to-minor mapping (say, each beacon named for its
      minor) and the frame's byte layout are to be worked out from a scan when it's built. A
      CR2032 reads about 3.0 V new; replace it around 2.5–2.6 V.
    - **Setting up a beacon from the app** (asked 2026-12-04): an admin assigns a beacon
      to an aircraft by picking it from a list, not by typing a minor. iOS shows iBeacons
      only to an app that ranges their UUID, so the list ranges known UUIDs in the
      foreground: the fleet UUID (beacons already set up, with the aircraft each minor
      belongs to and the unassigned ones by signal strength, nearest first) and the common
      factory defaults (AirLocate's `E2C56DB5-…`, DX-Smart's `FDA50693-…`), to flag a beacon
      that still needs its UUID written. Holding the phone next to a beacon picks it out by
      RSSI; the app then saves the aircraft's `beacon_minor` (and, on an empty fleet, offers
      to set the UUID and major). Cheap, vendor-neutral, and also a test-page diagnostic
      ("which of our beacons do I hear now?"). Programming the beacon itself (writing the
      UUID, major, minor, power and interval from the app) is possible over a CoreBluetooth
      connection, but DX-Smart's configuration protocol is the vendor's own and behind a
      connection password, and it ties the app to one beacon maker; worth it only if fleets
      set up many beacons and the vendor's app proves error-prone. Decide when beacon
      setup is built, after the probe settles the rules.

**Web parity (goal 5; after phase 7's first release, one step at a time, interleaved with
phases 8–10 as needed):**

11. **Everything the web does, in the app.** Each step ships when it's done well on a phone,
    and every step follows the same rule for sharing: whatever the web's version decides
    (validation, defaults, conflict handling, what a form sends) moves to core first if it's
    still in a script string, the web switches to it in the same change, and the app's
    native UI calls the same functions and the same `api/<group>-requests.ts` schemas. Only
    the UI is written twice. The times, labels, Part 91, removal, a manual flight, from/to
    dates and "Map all" landed during phase 5 (see the parity table). The order for the rest
    (accepted 2026-11-29; all of it on one branch, `app-parity`):
    1. **Flight edit conflicts** (done 2026-11-29): the 409 flow (the edit sends
       `base_history_id`; a 409, or a newer change when the form opens, opens an `Alert`
       with Reload only, as the web has no "save anyway": decided 2026-11-29). Then
       restoring removed flights (Show Removed Flights in the Flights filter).
    2. **The settings layout** (below): every section in the web's order, unbuilt pages
       hidden, and push notifications moved under This device.
    3. **Account** (Devices: rename and sign out; emails; delete), then **Aircraft**,
       **Pilots** and **Trackers**.
    4. **Users** and invites (with the "Add phone" QR code), **General** (with the
       timezone-change warning), **Duty limits**, **Notifications** (webhooks) and **Get
       started**.
    5. **Map content:** basemaps, overlays and named points first, regions (drawing polygons)
       last.
    6. **The other pages** (done 2026-11-30): maintenance, then accounting and analytics
       (heatmaps, the stream graph), on core's `maintenance`, `accounting` and `analytics`;
       then edit history (the forms' "Last changed by" line, as the web), bulk edit,
       collapsing a day, and default duty with the duty methods history.
    7. **What's left of the parity table** (added 2026-11-30, after step 6; done 2026-11-30):
       Export Flights (the file to the share sheet), then Appearance's map colors (per
       basemap), then General's "Set from map".

    **The settings layout.** The app's Settings tab mirrors the web's v0.10.0 settings
    (`settingsPages()` in `src/shared/settings.ts`): the same groups, pages, names and order.
    It's an iOS grouped `Form` whose rows push each page on the Settings stack, and a page is
    a `Form` too.

    | Section | Pages (web order) |
    |---|---|
    | Accounts (app only, at the top) | the account switcher and Add Account, as today |
    | This Device (the web's "This browser") | Appearance, Storage (clear the flight cache), Push Notifications |
    | Your Account | Account (Devices: rename and sign out; emails; delete the account) |
    | The instance, under its name | Get Started\*, General\*, Aircraft, Pilots, Trackers, Users\*, Duty Limits\*, Notifications\* (webhooks), Map Content\*, Export Flights |

    \* admin only, mixed into the order as on the web (no Admin subheading).

    Where it differs from the web:
    - Push settings are per device since #23, so they're under This Device as "Push
      Notifications". The web's admin Notifications page (webhooks) stays under the instance.
    - The web's ⋯ row menus become a context menu on touch-and-hold, plus swipe actions.
      Tapping a row opens its edit page.
    - The duty log is a tab already. Decided in step 2: its Settings row is under Your Account
      and shows only while the tab is hidden, and the toggle is Appearance → Show Duty, since
      it's kept on the phone (per account) like the theme.
    - Map content builds regions last; named points, overlays and basemaps come first.
    - Export Flights hands the file to the share sheet.
    - Analytics (the web's own page: accounting, heatmaps, the stream graph) is a page under
      Settings, the user's call (2026-11-30), not a fifth tab or a Flights page.
    - A page the app hasn't built yet is hidden, not a link to the web: each phone that opens
      the web adds a browser session to Devices. Decided in step 2: the instance's section
      keeps one "Open on the Web" row (a device link) until its pages are built, since an
      admin otherwise can't reach them from the phone. It went when step 5 was done, with the
      section's "Its other settings are on the web for now."
    The inventory, with each feature's native element on iOS and Android, is "Feature parity
    with the web" (taken 2026-11-13, its Settings rows rewritten for this layout 2026-11-29).
    Anything new on the web after that is planned with its app version.

## Open questions

None. Answered (2026-11-02): self-hosted unlock is one-time, $10, per user. cud moving to
the LLC on conversion is fine. The app is AGPL. One beacon per aircraft is acceptable, so
passive matching starts with beacons. Bundle ID / package is `dev.dummthings.wingbeat`
(dummthings.dev is the LLC's domain). Purchases are verified in the relay, not RevenueCat.
Instances get their relay key self-serve from web Settings, with a hostname check. Account
deletion happens in the app (`DELETE /api/me`). Sentry handles crash reporting. The API
contract is Zod schemas in core rather than Hono RPC, chosen for run-time checks across
versions and for sharing with the web. Answered later the same day: the app keeps the web's
sync protocol. Matching is decided in the Worker from individual phone events, derives what
to fill in from the tracker's fixed assignment (no mode setting), decides at takeoff, and
sticks for later flights until evidence contradicts it. Updates are OTA-first, with no staged
rollouts and no feature flags in bootstrap. Two pilots aboard is out of scope for now.
Beacons are monitored as one region per aircraft (no fleet passes 19 aircraft), so the OS
reports per-aircraft enters and exits with no ranging. Beacons alone settle trackers with a
fixed pilot or aircraft. Trackers with neither need location, or elimination when only one
pilot-aircraft pair fits. There's no fixed decision time (this replaces "decides at takeoff"
above): the matcher re-evaluates a flight as evidence arrives, over the airborne time each
phone's evidence covers, and a phone that was monitoring and didn't see the assigned aircraft
counts as evidence against the assignment. Answered in the web-risk review (2026-11-02):
the core bundle is a Text module with the nonce (the CSP has no `'self'` for scripts; since
review finding 11 it's served from a Worker route and loaded by a nonced `src`, not inlined),
`apps/mobile` isn't a root npm workspace, the web parses responses warn-only at first, and
the matcher ships behind a server-side `auto_assign` setting (`off` / `shadow` / `on`),
which is separate from the ruled-out bootstrap feature flags. Answered in the
restructuring (2026-11-02): Web Push in the dashboard replaces Pushover before the app
exists. A beacon probe proves passive matching before the app is built, and the app's phases
start only if it passes. Hosted instances call Expo directly. The push relay and the
self-hosted purchase wait for the first self-hoster, and until then the app pairs only with
hosted instances. Phase 1 is a general web refactor: all non-UI client logic moves to core,
not only what the app needs, and every route the web calls gets schemas. Times are always
shown in the operator's timezone with its abbreviation, whatever the device's zone. Instants
stay stored as UTC epochs, and duty records stay local dates and wall-clock times on
purpose.

Answered 2026-11-08, after phase 1's release: the app is built whether or not the beacon
probe passes, so the gate after phase 3 is gone and only phase 8 waits on the probe. Web Push
in the dashboard (phase 2) is deferred because Pushover works; app push (phase 7) replaces
Pushover instead. Next is phase 4.
