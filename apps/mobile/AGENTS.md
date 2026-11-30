# Wingbeat app (`apps/mobile`)

The Expo app for Wingbeat. The plan, its decisions and the phase 5 step list are in
`docs/mobile-app-plan.md` ("The app itself", "Phase 5 progress", and "Feature parity with
the web" for each feature's native element on iOS and Android); read the repo's `CLAUDE.md`
too. Read `docs/mobile-design-principles.md` before any UI change: native controls rather
than imitations, an Android counterpart for every choice, one shared component per concept,
and the layout lessons from device runs.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. Before writing code that touches an Expo,
EAS or React Native API, read the SDK version in `package.json` and check the docs
(https://docs.expo.dev/llms.txt indexes them; the reference pages are under
`/versions/latest/` while the app is on the latest SDK).

## Commands

Run these from `apps/mobile` with the system Node (24), not the repo's `nix` shell, whose
Node 20 is too old for this SDK:

```bash
npx expo install <package>   # never plain npm install for Expo packages: picks SDK-compatible versions
npm run type-check
npm test                     # Jest (jest-expo): __tests__/*-test.ts, for app logic in src/lib
npx expo-doctor
npx expo export --platform ios --platform android --output-dir <scratch dir>   # does it bundle?
```

The repo is a non-colocated jj repo, so EAS CLI commands need `EAS_NO_VCS=1`:
`EAS_NO_VCS=1 npx eas-cli@latest <command>`. A build also needs
`EAS_PROJECT_ROOT=<repo root>`: otherwise EAS uploads only `apps/mobile`, without
`packages/core` (the app's `file:` dependency). The repo root's `.easignore` keeps the upload
to the app and core; `build:inspect --stage archive --output <dir>` shows what's sent.

```bash
EAS_PROJECT_ROOT=$(realpath ../..) EAS_NO_VCS=1 npx eas-cli@latest build --profile development --platform android
```

## Sentry

Reporting is on only in a bundle built with `EXPO_PUBLIC_SENTRY_DSN` set (`src/lib/sentry.ts`).
It and `SENTRY_ORG` / `SENTRY_PROJECT` (plain) and `SENTRY_AUTH_TOKEN` (secret) are EAS
environment variables of the `preview` and `production` environments, so EAS Build reads them
and its builds upload their source maps (the `testflight` and `production` profiles set
`SENTRY_ALLOW_FAILURE`, so a failed upload doesn't fail the build: check its log for the upload). The `development` profile sets
`SENTRY_DISABLE_AUTO_UPLOAD` (a dev client loads its JS from Metro). An EAS Update bundles on
this machine, so EAS never uploads its maps and can't lend its secret token: upload them after
publishing. The script reads the token from `.env.sentry-build-plugin` here (`SENTRY_AUTH_TOKEN=…`,
gitignored, the user's own; never print it), and needs `SENTRY_URL` set as well, since the app
config doesn't name the server:

```bash
EAS_NO_VCS=1 npx eas-cli@latest update --channel production --environment production --platform ios --message "..."
SENTRY_URL=https://sentry.io/ SENTRY_ORG=dumm-software-llc SENTRY_PROJECT=wingbeat-mobile npx sentry-expo-upload-sourcemaps dist
```

`--platform ios` while the app is iOS only: without it the export also bundles web, which fails
(no `react-native-web`). The runtime version is the native fingerprint, so an update reaches only
builds with the same one: `npx expo-updates fingerprint:generate --platform ios` gives the local
hash, and `eas build:list --json` shows each build's `fingerprint.hash`. Check the hash
matches the target build's before publishing. Build 8 (1.0.0, the `production` profile and
channel, iPhone only) is `e7a47ea5…`. Build 7 (0.1.0, `preview`, `1e182fbd…`) takes no update
from a tree with build 8's native config. The app icon and `.gitignore` are in the fingerprint,
so changing either needs a new build.

A store build (the `testflight` or `production` profile) needs a `version` in `app.config.ts`
higher than the last one Apple approved: App Store Connect rejects a build under an approved
version (ITMS-90186/90062), after the build has spent quota. `autoIncrement` only raises the
build number. Raise the version first, by semver (1.0.0 → 1.1.0 for new features). It isn't in
the fingerprint, so the runtime, and which updates reach the build, stay the same.

Reading Sentry events, not only uploading maps, needs a token with event read scopes: the
user's personal one is `SENTRY_READ_TOKEN=…` in `.env.sentry-read.local` here (gitignored; load
it into a variable, never print it), for `https://sentry.io/api/0/organizations/dumm-software-llc/issues/`.

`.gitignore` must keep ignoring `.env.sentry-build-plugin`, `dist/` and `.expo/`: otherwise a jj
snapshot commits the token file to `@`. If that happens, restore `.gitignore` and
`jj file untrack .env.sentry-build-plugin .expo dist expo-env.d.ts`.

Never send flight or location data: anything new that could reach an event (a breadcrumb, a
tag, an `extra`) goes through `src/lib/sentry-scrub.ts`'s rules.

## Rules

- `@wingbeat/core` is a `file:` dependency, not a workspace: the app keeps its own
  `package-lock.json`. Logic the web also needs goes in `packages/core`; app-only logic goes
  in `src/lib`.
- `ios/` and `android/` are generated (`expo prebuild`) and gitignored. Configure native
  behavior in `app.config.ts` and config plugins, never by hand.
- Every native module the plan uses is already installed, so most changes ship as an EAS
  Update. Adding a native module or changing a config plugin changes the `fingerprint`
  runtime and needs a new store build: batch it into a planned native release.
- Routes live in `src/app/` (Expo Router); everything else in `src/lib/`.
- Colors come from the design tokens (`useTokens()` in `src/lib/theme.ts`, from
  `@wingbeat/core/tokens`), never literals.
- A form's writes go through `useBusy`'s `run` (`src/lib/use-busy.ts`), and a form that closes
  after one closes with its `close`, never `router.back()` inside `run`: `close` keeps the form
  disabled while it dismisses, so a second Save can't write again.
