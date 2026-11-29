# Wingbeat

## Design system — use it for every UI change

This app follows the **Wingbeat** design system. The reference export lives at
`docs/Wingbeat Design System.zip` (unzip to browse; see `docs/design-system.md`
for what's in it) — tokens, type scale, color, spacing, elevation, and component
specs all come from there. Before writing new UI:

1. **Reach for a token before a literal.** All colors, radii, shadows, fonts,
   weights, tracking, and motion values are CSS custom properties, e.g. `var(--accent)`,
   `var(--radius-md)`, `var(--font-ui)`, `var(--duration-fast)`. Their values are in
   `packages/core/src/tokens.ts`, and `themeVars()` in `src/shared/theme.ts` generates the
   properties from them. Never hand-write a hex color, `px` radius, or `system-ui` font
   stack that already has a token — grep `tokens.ts` and `theme.ts` first.
   - A MapLibre layer can't consume `var(--x)` directly (it draws on a WebGL canvas) — use
     `getAccentColor()` / `getSuccessColor()` / `getDangerColor()` / `getSurfaceColor()` /
     `getCssVar(name, fallback)` from `themeRuntimeScript()`
     (`shared/theme.ts`) instead of a hardcoded fallback hex.
2. **Reach for an existing shared component before building a new one.** Check
   `src/shared/` for something that already does this before writing new markup
   or CSS:
   - `brand.ts` — logo lockup + favicon (`logoLockupMarkup()`, `logoFaviconHref()`)
   - `icons.ts` — Lucide icon rendering (`icon()`, plus the runtime script that
     auto-renders `data-lucide` placeholders anywhere in the DOM)
   - `status.ts` — status dot/chip primitive (`statusDot()`, `statusChip()`) for
     any in-flight/on-ground/GPS-freshness/active-state indicator
   - `buttons.ts` — `.btn-primary` / `.btn-secondary` and the shared `.chevron`
     disclosure-triangle pattern (rotates via `[data-open]`, filled by
     `icon('chevron-right')` — don't reintroduce a `▼`/`▶` text glyph)
   - `segmented-control.ts` — the tab/toggle-row primitive (page nav tabs,
     theme switcher); reuse its classes for any new 2–3-way inline toggle
   - `toggle.ts` — collapsible-section open/close behavior (pairs with
     `.chevron[data-open]`)
   - `download.ts` — `downloadBlob(blob, filename)`, for any file a page builds and
     saves (exports, GeoJSON, the duty PDF)
   - `map-controls.ts`, `sidebar.ts`, `settings.ts`, `filters.ts`,
     `aircraft-info.ts`, `elevation.ts` — map chrome, sidebar/panel toggle,
     settings modal, the shared filter section, and other larger composite
     patterns already used by both the dashboard and analytics pages
   If two pages or two components need visually the same thing, it belongs in
   `src/shared/`, not copy-pasted — see the segmented-control extraction for the
   pattern to follow (one shared class set, imported by both consumers, wired
   into the page-level `<style>` composition in `dashboard.ts`/`analytics.ts`
   exactly once).
3. **New scrollable overlay?** Also see `docs/frontend-patterns.md` (iOS
   touchmove allowlist) — unrelated to the design system but a common miss when
   adding new modals/panels.
4. **Form layout on phones?** `site/scripts/preview-form.mjs` measures a dialog's fields at
   phone width with the real stylesheet and can simulate iOS's date/time input sizing — see
   `docs/frontend-patterns.md` ("Checking form layout at phone width").

When a change can't reuse an existing token or component and genuinely needs
something new, add it to `src/shared/` (following the existing `*Styles()` /
`*Markup()` / `*Script()` export pattern) rather than inlining it in a
page-specific file, so the next UI change has it to reuse too.

## Core — `@wingbeat/core`

Logic the web and the mobile app share lives in `packages/core/src/`, not in the page
script strings. `docs/mobile-app-plan.md` ("Phase 1 progress and conventions") has the full
conventions. The ones a change is most likely to miss:

- **New core logic** goes in `packages/core/src/<name>.ts`, listed in `exports` in
  `packages/core/package.json`. What's left in `src/` as a script string is the HTML built
  from core's results.
- **Page globals**: a function the page scripts call is bound by hand in
  `src/client/core-entry.ts`, which also binds page state at call time.
- **Parameters, not page state**: core takes `tz` first and then `now` (Unix seconds)
  rather than reading the settings or the clock.
- **A new route** gets a response schema in `packages/core/src/api/<group>.ts` and a
  response-shape test in `test/worker-sql.test.mjs` in the same change.

## Doc screenshots — `data-doc-shot` tags

Some elements in `src/shared/*.ts` / `src/dashboard/markup.ts` / `src/analytics/markup.ts`
carry a `data-doc-shot="<slug>"` attribute (inert at runtime — same idea as
`data-testid`). These are the anchors `site/scripts/gen-doc-shots.mjs` uses to screenshot
real UI for the docs site (see `docs/doc-screenshots-plan.md`). If you move, rename, or
remove a `data-doc-shot` element, update `site/scripts/doc-shots.manifest.mjs` (or the tag
itself) in the same change — otherwise the next `npm run docs:shots` run fails loudly
instead of a doc page silently going stale.

## Docs-site home page — `npm run docs:showcase`

The docs site's home page (prose in `site/content/_index.md` + shortcodes in
`site/layouts/_shortcodes/`; styles, scripts and demos from `src/showcase/`, generated into
`site/data/showcase.json` and `site/static/showcase/`) renders the real status cards, flight list/tracks, maintenance
view, duty log, accounting, heatmaps and stream graph from sample data by calling the
render chunks directly (`aircraft-cards.ts`, `track-render.ts`,
`dashboardScriptsFlightListRender`, `aircraftInfoRenderScript`, `pilotDutyRenderScript`,
analytics `time`/`accounting`/`layers`/streamgraph render). Keep those chunks free of
dashboard/analytics page state (take data and elements as arguments). After changing any
of them, or their styles, re-run `nix develop path:./nix --command npm run docs:showcase`
and commit the regenerated output. `--check` fails if it's stale. See `site/README.md`.

## Tests — `npm test`

Run `nix develop path:./nix --command npm test` after changing `packages/core/src/` (`duty`,
`flight-edits`, `time`, `flight-store`, …), `pilot-duty.ts` or `flight-edits.ts`: `test/` runs core,
imported directly (`test/core.mjs`, `test/duty-fixtures.mjs`), against the duty-log compliance spec
in `docs/duty-log-editing-plan.md`, and the shipped core bundle and the script strings in a
`node:vm` context (see `test/harness.mjs`).
Run it too after changing the flight-correction or duty-day routes in `src/index.ts`, or adding a
migration: `test/worker-sql.test.mjs` runs the real Worker in Miniflare against a fresh D1 with
every migration applied (see `test/worker.mjs`).
Every route group's write routes validate their bodies with the request schemas in
`packages/core/src/api/<group>-requests.ts`, which strip unknown keys: a new field a form
sends must be added there too, or the handler never sees it.
Settings' navigation (its `#settings/<page>` history, the phone drill-down, detail views, the
row menu: `src/shared/settings.ts`, `row-menu.ts`) has no DOM in `npm test`; after changing it run
`nix develop path:./nix --command npm run check:nav`, which drives the real app in Chromium.

## Migrations

`migrations/0001_initial.sql` is the full schema. Number new migrations sequentially from
`0002_` up, never edit one that has shipped, and keep tenant data (trackers, named points,
regions) out of them (see README.md, "Database migrations").

The `edit_history` triggers (0002, on `flight_corrections`, `duty_days`, `pilot_default_duty`,
`duty_method_history` and the `pilot_id`/`aircraft_tail` of `flights`) list their columns
explicitly. A migration that adds a column to one of those tables (or another assignment field
to `flights`) must drop and recreate the affected triggers, or the new column isn't recorded in
the history.
