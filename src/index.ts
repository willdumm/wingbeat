import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { Env, Tenant, Point, Flight, FlightRecord, FlightPoint, InviteToken, Webhook, TileOverlay, FlightCorrection, DutyDay, DefaultDuty, DutyMethodEntry } from './types';
import { maybePoll, pollAllActive, pollAllActiveForce, testFeed } from './poller';
import { checkPublicHttpsUrl } from './safe-fetch';
import { mapshareUrl } from './notifications';
import { queryAircraft, queryPilots, queryTrackers } from './queries';
import { checkAppPushReceipts } from './app-push';
import { checkAlerts } from './alert-push';
import { resegment } from './segmentation';
import { geocodePendingPoints, geocodeLivePoint, invalidateNamedPointsCache, computeLiveLabel, resolveRefPoint } from './geocoding';
import { haversineMiles, SPEED_THRESHOLD_KMH } from '@wingbeat/core/regions';
import { flightCorrectionKey } from '@wingbeat/core/flight-store';
import { coreBundle, coreBundlePath } from './shared/core-bundle';
import { dashboardHTML } from './dashboard';
import { analyticsHTML } from './analytics';
import { generateToken, sha256Hex, deviceNameFromUA, pairedDeviceName, noAccessHTML, joinHTML, joinErrorHTML, appPairLink, appConnectHTML, appConnectSignedOutHTML, demoSignInHTML, loginHTML, loginCodeHTML } from './auth';
import { emailEnabled, normalizeEmail, sendConfirmEmail, sendInviteEmail, sendSignInEmail, type EmailContext } from './email';
import { loadSettings, invalidateSettingsCache, settingsAsInstance } from './settings';
import { basemapKeyFromLabel, FALLBACK_BASEMAP, validPmtilesUrl, validTileTemplate } from '@wingbeat/core/basemaps';
import type { BasemapPreset } from '@wingbeat/core/basemaps';
import { BasemapOrderRequest, BasemapRequest } from '@wingbeat/core/api/basemaps-requests';
import type { BasemapRow } from '@wingbeat/core/api/basemaps';
import type { VectorBasemap } from '@wingbeat/core/api/bootstrap';
import { lookupTileMetadata, sanitizeAttribution } from './tile-metadata';
import { MAX_DUTY_DAYS_PER_REQUEST, MAX_FLIGHT_TEXT_LENGTH, MAX_DUTY_NOTE_LENGTH, MAX_FLIGHT_SECS } from '@wingbeat/core/record-limits';
import { BaseHistoryQuery } from '@wingbeat/core/api/requests';
import { AssignmentRequest, BulkFlagsRequest, CorrectionRequest } from '@wingbeat/core/api/corrections-requests';
import { DefaultDutyRequest, DutyDaysClearRequest, DutyDaysRequest, DutyMethodRequest } from '@wingbeat/core/api/duty-requests';
import { MAX_DEVICE_NAME_LENGTH, SessionRenameRequest, deviceNameLength } from '@wingbeat/core/api/me-requests';
import { PushDeviceRequest, PushSubscriptionsRequest } from '@wingbeat/core/api/push-requests';
import { PairRequest } from '@wingbeat/core/api/app-requests';
import { APP_CONNECT_PATH, appConnectCallbackUrl, base64url, isCodeChallenge, isCodeVerifier, isConnectState } from '@wingbeat/core/app-connect';
import { APPLE_APP_SITE_ASSOCIATION, parseFlightPath } from '@wingbeat/core/flight-link';
import { API_VERSION, APP_VERSION_HEADER, MAX_APP_VERSION_LENGTH, MIN_CLIENT_LEVEL } from '@wingbeat/core/api/version';
import { EmailAddRequest, InviteRequest, UserUpdateRequest } from '@wingbeat/core/api/users-requests';
import { ApplyAssignmentRequest, TestFeedRequest, TrackerCreateRequest, TrackerUpdateRequest } from '@wingbeat/core/api/trackers-requests';
import { OverlayRequest } from '@wingbeat/core/api/overlays-requests';
import { AircraftCreateRequest, AircraftUpdateRequest } from '@wingbeat/core/api/aircraft-requests';
import { PilotCreateRequest, PilotUpdateRequest } from '@wingbeat/core/api/pilots-requests';
import { APP_NAME_MAX_LENGTH, SETTING_NUMBER_RANGES, SettingsRequest } from '@wingbeat/core/api/settings-requests';
import { BEACON_ID_MAX, BEACON_UUID_RE, MAX_PRESENCE_DETAIL_LENGTH, MAX_PRESENCE_EVENTS_PER_DAY, PRESENCE_DETAIL_HEAD, PRESENCE_EXPORT_PAGE, PresenceEventsRequest, PresenceExportQuery, parseBeaconId } from '@wingbeat/core/api/presence-requests';
import { WebhookCreateRequest, WebhookUpdateRequest } from '@wingbeat/core/api/webhooks-requests';
import { FeatureCollectionImportRequest, RegionRequest } from '@wingbeat/core/api/regions-requests';
import { NamedPointCreateRequest, NamedPointUpdateRequest } from '@wingbeat/core/api/named-points-requests';
import { zValidator } from '@hono/zod-validator';
import * as z from 'zod/mini';
import { en as zodEnglish } from 'zod/locales';

const SESSION_COOKIE = 'session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 365;
/** The Set-Cookie value that signs this browser in with `token`, or out when it's ''. */
function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Max-Age=${token ? SESSION_MAX_AGE : 0}; Path=/`;
}
// The server enforces expiry: a session unused for this long is rejected and deleted.
const SESSION_IDLE_SECS = 90 * 24 * 3600;
// last_seen_at is refreshed on authenticated requests at most this often.
const SESSION_TOUCH_SECS = 3600;
const DEVICE_LINK_TTL_SECS = 15 * 60;
/** The demo tenant's sign-in form posts here (demoSession). */
const DEMO_SIGN_IN_PATH = '/demo/sign-in';

type AuthUser = { id: number; name: string; role: string; pilot_id: number | null; sessionId: number; device_name: string | null };
type Variables = { user: AuthUser; db: D1Database; tenant: Tenant; cspNonce: string };

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

// ── Request validation ────────────────────────────────────────────────────────
// The write routes the web and the app call validate their JSON body (and a delete its
// query) with the request schemas in @wingbeat/core/api, which strip unknown keys and check
// each field's type (docs/mobile-app-plan.md, "The API contract"). A request that doesn't
// match gets a 400 { error } naming the first field that's wrong; the handlers keep their
// own checks of what the values mean.

// zod/mini has no messages of its own.
z.config(zodEnglish());

// zod/mini schemas have no methods (the validator's default calls schema.safeParseAsync), so
// it gets z.safeParseAsync; the cast is only because TypeScript can't resolve the validator's
// result type for a generic S. TODO: drop the validationFunction and the cast once
// @hono/zod-validator (0.9.1 here) calls zod/mini schemas itself.
function valid<T extends 'json' | 'query', S extends z.ZodMiniType>(target: T, schema: S) {
  return zValidator(target, schema, (result, c) => {
    if (result.success) return;
    const issue = result.error.issues[0];
    return c.json({ error: (issue.path.length ? issue.path.join('.') + ': ' : '') + issue.message }, 400);
  }, { validationFunction: (sch, value) => z.safeParseAsync(sch, value) as never });
}

// A JSON body that doesn't parse (the validator's 400) gets a JSON error like any other bad
// request; every other error is handled as Hono does by default.
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    if (err.status === 400 && !err.res) return c.json({ error: err.message }, 400);
    return err.getResponse();
  }
  console.error(err);
  return c.text('Internal Server Error', 500);
});

type AppContext = Context<{ Bindings: Env; Variables: Variables }>;

type SessionLookup = { id: number; user_id: number; name: string; role: string; pilot_id: number | null; device_name: string | null; last_seen_at: number; token_hashed: number; app_version: string | null };

// Finds the live session for a cookie value. New rows store sha256(cookie) with
// token_hashed = 1; legacy rows hold the raw cookie with token_hashed = 0. The token_hashed
// condition keeps a hash read from the DB from working as a cookie. Idle-expired sessions
// are deleted and reported as absent; legacy rows are upgraded in place. The app's
// X-Wingbeat-App header is recorded in app_version, written only when it changes.
async function lookupSession(c: AppContext, raw: string): Promise<SessionLookup | null> {
  const hash = await sha256Hex(raw);
  const db = c.var.db;
  const row = await db.prepare(
    `SELECT s.id, s.user_id, u.name, u.role, u.pilot_id, s.device_name, s.last_seen_at, s.token_hashed, s.app_version
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE (s.token = ?1 AND s.token_hashed = 1) OR (s.token = ?2 AND s.token_hashed = 0)`
  ).bind(hash, raw).first<SessionLookup>();
  if (!row) return null;
  const now = Math.floor(Date.now() / 1000);
  if (now - row.last_seen_at > SESSION_IDLE_SECS) {
    await db.prepare('DELETE FROM sessions WHERE id = ?').bind(row.id).run();
    return null;
  }
  const writes: Promise<unknown>[] = [];
  if (row.token_hashed === 0) {
    writes.push(db.prepare('UPDATE sessions SET token = ?, token_hashed = 1 WHERE id = ? AND token_hashed = 0').bind(hash, row.id).run());
  }
  if (now - row.last_seen_at > SESSION_TOUCH_SECS) {
    writes.push(db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(now, row.id).run());
  }
  const appVersion = c.req.header(APP_VERSION_HEADER)?.slice(0, MAX_APP_VERSION_LENGTH).trim();
  if (appVersion && appVersion !== row.app_version) {
    writes.push(db.prepare('UPDATE sessions SET app_version = ? WHERE id = ?').bind(appVersion, row.id).run());
  }
  if (writes.length) c.executionCtx.waitUntil(Promise.all(writes));
  return row;
}

function sessionUser(row: SessionLookup): AuthUser {
  return { id: row.user_id, name: row.name, role: row.role, pilot_id: row.pilot_id, sessionId: row.id, device_name: row.device_name };
}

const requireAdmin: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  if (c.get('user').role !== 'admin') return c.json({ error: 'Forbidden' }, 403);
  return next();
};

const _defaultTrackerIdCache = new Map<string, number | null>();
function invalidateTrackerCache(tenantKey: string) { _defaultTrackerIdCache.delete(tenantKey); }

function meJson(u: AuthUser) {
  return { id: u.id, name: u.name, role: u.role, pilot_id: u.pilot_id, device_name: u.device_name, session_id: u.sessionId };
}

async function queryTileOverlays(db: D1Database) {
  const { results } = await db.prepare(
    'SELECT id, label, url, attribution, max_zoom, default_enabled, default_enabled_by_basemap FROM tile_overlays ORDER BY id ASC'
  ).all<Omit<TileOverlay, 'default_enabled_by_basemap'> & { default_enabled_by_basemap: string | null }>();
  // Attribution is rendered as HTML on every viewer's map, so it's sanitized on the
  // way out (which also covers rows saved before sanitizing existed).
  return results.map(r => ({
    ...r,
    attribution: r.attribution ? sanitizeAttribution(r.attribution) || null : null,
    default_enabled_by_basemap: r.default_enabled_by_basemap ? JSON.parse(r.default_enabled_by_basemap) : null,
  }));
}

const BASEMAP_COLUMNS = 'id, key, label, kind, url, attribution, max_zoom, detect_retina, shown, sort_order';

/** Every basemap row, hidden ones included, in display order (attribution sanitized, as for overlays). */
async function queryBasemaps(db: D1Database): Promise<BasemapRow[]> {
  const { results } = await db.prepare(
    `SELECT ${BASEMAP_COLUMNS} FROM basemaps ORDER BY sort_order ASC, id ASC`
  ).all<BasemapRow>();
  return results.map(r => ({ ...r, attribution: r.attribution ? sanitizeAttribution(r.attribution) || null : null }));
}

/**
 * The basemaps as clients draw them: the shown rows, raster ones as `basemaps` and vector ones
 * as `vector_basemaps` (drawn by the app and the web's MapLibre maps). The web's pages
 * inline `basemaps`, and the dashboard and analytics `vector_basemaps` too. Each
 * carries its `order` among both, so the app can list them in the tenant's order.
 */
function clientBasemaps(rows: BasemapRow[]): { basemaps: BasemapPreset[]; vector_basemaps: VectorBasemap[] } {
  const basemaps: BasemapPreset[] = [];
  const vector_basemaps: VectorBasemap[] = [];
  let order = 0;
  for (const r of rows) {
    if (!r.shown) continue;
    const attribution = r.attribution ?? '';
    if (r.kind === 'vector') {
      vector_basemaps.push({ id: r.key, label: r.label, url: r.url, attribution, ...(r.max_zoom ? { maxZoom: r.max_zoom } : {}), order: order++ });
      continue;
    }
    // A path on this host: the removed tile proxy's, which nothing serves.
    if (!validTileTemplate(r.url)) continue;
    basemaps.push({ id: r.key, label: r.label, url: r.url, attribution, maxZoom: r.max_zoom ?? 18, ...(r.detect_retina ? { detectRetina: true } : {}), order: order++ });
  }
  return { basemaps: basemaps.length > 0 ? basemaps : [FALLBACK_BASEMAP], vector_basemaps };
}

/** Whether s is a real `YYYY-MM-DD` date (not e.g. 2026-02-31, which Date rolls over). */
function isDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === s;
}

/** `YYYY-MM-DD` → UTC midnight; null when missing or malformed. */
function parseDateParam(s: string | undefined): Date | null {
  if (!s || !isDateKey(s)) return null;
  return new Date(s + 'T00:00:00Z');
}

/** Completed flights still missing an origin or destination label. */
async function countUnlabeledFlights(db: D1Database, trackerId: number): Promise<number> {
  const row = await db.prepare(`
    SELECT COUNT(*) AS n FROM flights
    WHERE tracker_id = ? AND (origin_label IS NULL OR (destination_label IS NULL AND end_time IS NOT NULL))
  `).bind(trackerId).first<{ n: number }>();
  return row?.n ?? 0;
}

// Hostname only, no port: ports never distinguish tenants (production is all
// 443, and `wrangler dev` serves localhost:8787 while routing maps use "localhost").
function reqHost(url: string): string {
  try { return new URL(url).hostname; } catch { return 'localhost'; }
}

// ── Tenant routing ────────────────────────────────────────────────────────────

let _routingCache: { raw: string; map: Record<string, string> } | null = null;
function parseRouting(env: Env): Record<string, string> | null {
  if (_routingCache?.raw !== env.CUSTOMER_ROUTING) {
    try {
      _routingCache = { raw: env.CUSTOMER_ROUTING, map: JSON.parse(env.CUSTOMER_ROUTING) };
    } catch {
      return null;
    }
  }
  return _routingCache.map;
}

let _demoCache: { raw: string | undefined; bindings: unknown[] } | null = null;
/** Whether the hosting config marks this binding's tenant as a demo (Env.DEMO_BINDINGS). */
function isDemoBinding(env: Env, bindingName: string): boolean {
  if (!_demoCache || _demoCache.raw !== env.DEMO_BINDINGS) {
    let bindings: unknown = [];
    try {
      bindings = JSON.parse(env.DEMO_BINDINGS ?? '[]');
    } catch {
      console.error('DEMO_BINDINGS is not valid JSON; no tenant is a demo');
    }
    _demoCache = { raw: env.DEMO_BINDINGS, bindings: Array.isArray(bindings) ? bindings : [] };
  }
  return _demoCache.bindings.includes(bindingName);
}

// D1 bindings are looked up dynamically by the name in CUSTOMER_ROUTING; this
// helper confines the cast so Env itself can stay strictly typed.
function tenantDb(env: Env, bindingName: string): D1Database | undefined {
  return (env as unknown as Record<string, D1Database | undefined>)[bindingName];
}

// ── Security headers ──────────────────────────────────────────────────────────
//
// Registered first so it wraps every response (including the routing/auth middleware's own
// 4xx/redirects). HTML responses also get a Content-Security-Policy whose script-src is a
// per-request nonce: page renderers put `nonce="..."` on every <script> they emit, and the
// markup/client code uses no inline event-handler attributes, `javascript:` URLs or eval, so
// nothing else needs to execute inline. 'strict-dynamic' lets those nonced scripts load the
// SRI-pinned libraries and typst.ts (a dynamic import() in shared/pilot-duty.ts) without
// allowlisting hosts; the host sources are only a fallback for browsers without it.
//   - style-src 'unsafe-inline': MapLibre and the app set inline style attributes at runtime.
//   - img-src https: data: blob:: map tiles/overlays come from arbitrary user-configured hosts.
//   - connect-src https:: pmtiles range requests, typst wasm/font fetches, tile-metadata hosts.
//   - 'wasm-unsafe-eval' + 'unsafe-eval': the typst.ts compiler is WebAssembly, and its wasm-bindgen
//     glue calls `new Function` (js_sys::Function). Nothing else in the app uses eval; remove
//     'unsafe-eval' if the PDF export ever moves to a build without it.
//   - Referrer-Policy strict-origin-when-cross-origin: browsers fetch the keyless basemap tiles
//     (OpenTopoMap, USGS, Esri) directly and some providers want a Referer, so the origin is
//     still sent cross-origin; path and query (e.g. /join/<token>) never leave the site.
function buildCsp(nonce: string, path: string): string {
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval' 'unsafe-eval' https://unpkg.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net`,
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
    "img-src 'self' https: data: blob:",
    "connect-src 'self' https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    // wingbeat: is POST /app/connect's redirect back to the app, so only that page allows it.
    path === '/app/connect' ? "form-action 'self' wingbeat:" : "form-action 'self'",
  ].join('; ');
}

app.use('*', async (c, next) => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  c.set('cspNonce', nonce);
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Permissions-Policy', 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()');
  // Keep every instance out of search engines: tenant hostnames are public in
  // certificate-transparency logs. This header, not robots.txt, is what keeps a URL out
  // of the index (a crawler blocked by robots.txt never sees a noindex).
  c.header('X-Robots-Tag', 'noindex, nofollow');
  if (new URL(c.req.url).protocol === 'https:') {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if ((c.res.headers.get('Content-Type') ?? '').startsWith('text/html')) {
    c.header('Content-Security-Policy', buildCsp(nonce, c.req.path));
  }
});

// Ahead of tenant routing and auth, so crawlers get the rules on any host while signed out.
app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));

// Also for any host, and without a redirect to /login, which iOS wouldn't follow.
app.get('/.well-known/apple-app-site-association', (c) => c.json(APPLE_APP_SITE_ASSOCIATION));

// Also ahead of them: it's the same public code for every tenant, and a page's script tag
// has no use for a login redirect. The path changes with the content, hence `immutable`.
app.get(coreBundlePath, (c) => c.body(coreBundle, 200, {
  'Content-Type': 'text/javascript; charset=utf-8',
  'Cache-Control': 'public, max-age=31536000, immutable',
}));

app.use('*', async (c, next) => {
  const routing = parseRouting(c.env);
  if (!routing) return c.text('CUSTOMER_ROUTING is not valid JSON', 500);

  const host = reqHost(c.req.url);
  const bindingName = routing[host];
  if (!bindingName) return c.text('Not Found', 404);

  const db = tenantDb(c.env, bindingName);
  if (!db) {
    console.error(`Binding "${bindingName}" not found for host ${host}`);
    return c.text('Internal Server Error', 500);
  }

  c.set('db', db);
  c.set('tenant', { db, key: bindingName, host, expoAccessToken: c.env.EXPO_ACCESS_TOKEN, demo: isDemoBinding(c.env, bindingName) });
  return next();
});

// ── Auth middleware ───────────────────────────────────────────────────────────

/** Minimum length of POLLER_SECRET; a shorter (or missing) secret disables the admin API. */
const MIN_POLLER_SECRET_LENGTH = 16;

/** SHA-256 digest of a string, so two values of any length compare in constant time. */
function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
}

/**
 * Bearer-token gate for the operator-only /api/admin/* routes. Fails closed when
 * POLLER_SECRET is unset or too short, and compares SHA-256 digests in constant time.
 */
const requireBearer: MiddlewareHandler<{ Bindings: Env; Variables: Variables }> = async (c, next) => {
  const secret: unknown = c.env.POLLER_SECRET;
  if (typeof secret !== 'string' || secret.length < MIN_POLLER_SECRET_LENGTH) {
    console.error(`POLLER_SECRET is unset or shorter than ${MIN_POLLER_SECRET_LENGTH} characters; admin API disabled`);
    return c.text('Admin API unavailable', 503);
  }
  const auth = c.req.header('Authorization');
  if (!auth) return c.text('Unauthorized', 401);
  const [given, expected] = await Promise.all([sha256(auth), sha256(`Bearer ${secret}`)]);
  if (!crypto.subtle.timingSafeEqual(given, expected)) return c.text('Unauthorized', 401);
  return next();
};

// c.req.path is Hono's decoded path (the one its router matches on), so `/api/%61dmin/...`
// is seen here as the admin route it will be dispatched to. Don't use
// new URL(c.req.url).pathname for routing decisions: it keeps percent-encoding.
const isAdminPath = (path: string) => path === '/api/admin' || path.startsWith('/api/admin/');

app.use('*', async (c, next) => {
  const path = c.req.path;

  if (path === '/login' || path === LOGIN_CODE_PATH || path === '/location' || path === DEMO_SIGN_IN_PATH) return next();
  if (path.startsWith('/join/') || path === '/api/app/pair') return next();
  // Reads the session cookie itself, to say "not signed in" there rather than redirect.
  if (path === APP_CONNECT_PATH) return next();

  // Admin routes take the bearer token, never a session cookie.
  if (isAdminPath(path)) return requireBearer(c, next);

  // The app sends its session token as a bearer (docs/mobile-app-plan.md, "Auth and
  // pairing"). The header alone decides: a request that has one is judged by it, any cookie
  // is ignored, and a failed bearer is a 401 on every path, pages included, which the app
  // reads as "signed out" rather than following a redirect to /login. An empty header
  // carries no credential and counts as none.
  const authorization = c.req.header('Authorization');
  if (authorization) {
    const bearer = /^Bearer +(\S+)$/i.exec(authorization)?.[1];
    const row = bearer ? await lookupSession(c, bearer) : null;
    if (!row) return c.json({ error: 'This device was signed out. Pair it again to sign in.' }, 401);
    c.set('user', sessionUser(row));
    return next();
  }

  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const row = await lookupSession(c, token);
    if (row) {
      c.set('user', sessionUser(row));
      return next();
    }
  }

  // A fetch would follow the redirect and get the login page's HTML with a 200; a client
  // needs to see that its session is gone. Pages still go to /login.
  if (path === '/api' || path.startsWith('/api/')) {
    return c.json({ error: 'Your session has expired. Reload the page to sign in again.' }, 401);
  }
  // A flight's link is still there after signing in.
  return c.redirect(parseFlightPath(path) ? '/login?return=' + encodeURIComponent(path) : '/login');
});

// ── Helpers ───────────────────────────────────────────────────────────────────

async function resolveTrackerId(tenant: Tenant, param: string | undefined): Promise<number | null> {
  if (param) {
    const id = parseInt(param, 10);
    return isNaN(id) ? null : id;
  }
  const cached = _defaultTrackerIdCache.get(tenant.key);
  if (cached !== undefined) return cached;
  const row = await tenant.db.prepare(
    'SELECT id FROM trackers WHERE active = 1 AND deleted = 0 ORDER BY id ASC LIMIT 1'
  ).first<{ id: number }>();
  const id = row?.id ?? null;
  _defaultTrackerIdCache.set(tenant.key, id);
  return id;
}

// ── Auth routes ───────────────────────────────────────────────────────────────

app.get('/login', async (c) => {
  const settings = await loadSettings(c.var.tenant);
  const returnTo = signInReturnPath(c.req.query('return'));
  if (c.var.tenant.demo) return c.html(demoSignInHTML(settings.app_name, returnTo));
  if (emailEnabled(c.env)) return c.html(loginHTML(settings.app_name, returnTo));
  return c.html(noAccessHTML(settings.app_name));
});

// ── Email sign-in ────────────────────────────────────────────────────────────
//
// docs/mobile-app-plan.md, "Email sign-in, email invites and finding your instance" (2). The
// /login form emails a device link (signs in the browser that opens it) and a 6-digit code
// (signs in this browser, with the address, at LOGIN_CODE_PATH). Both answers are the same
// whether or not the address has an account here.

const LOGIN_CODE_PATH = '/login/code';
const RATE_LIMITED_MESSAGE = 'Too many tries. Wait a minute and try again.';
const ENTER_EMAIL_MESSAGE = 'Enter an email address.';
const ADDRESS_TAKEN_MESSAGE = 'That address is on another account';
const TOO_MANY_PENDING_MESSAGE = 'Too many confirmation emails are waiting to be opened. Open one, or try again in a few days.';
/** A /login link and code last as long as any device link. */
const LOGIN_LINK_TTL_SECS = DEVICE_LINK_TTL_SECS;
/** How long an emailed invite's or a new address's link lasts. */
const EMAIL_LINK_TTL_SECS = 7 * 24 * 3600;
/** Wrong codes that use a /login token up. */
const MAX_LOGIN_CODE_ATTEMPTS = 5;
/**
 * /login tokens an address may have unexpired (used or not, so a token burned by wrong codes
 * still counts), and in a day; past either, /login sends nothing. With MAX_LOGIN_CODE_ATTEMPTS,
 * they cap guesses at an address's code at 15 per 15 minutes and 50 a day.
 */
const MAX_LIVE_LOGIN_LINKS = 3;
const MAX_DAILY_LOGIN_LINKS = 10;
const DAY_SECS = 24 * 3600;
/** Pending address confirmations a user may have at once: distinct addresses, and links in all (resends). */
const MAX_PENDING_EMAILS = 5;
const MAX_PENDING_EMAIL_LINKS = 10;

/** A random 6-digit code. */
function loginCode(): string {
  const [n] = crypto.getRandomValues(new Uint32Array(1));
  return String(n % 1_000_000).padStart(6, '0');
}

/** The stored form of a code: hashed with its token, so equal codes hash differently. */
const loginCodeHash = (token: string, code: string) => sha256Hex(`${token}:${code}`);

/** Whether this client IP is over the login rate limit (Env.LOGIN_RATE_LIMIT; none when unset). */
async function loginRateLimited(c: AppContext): Promise<boolean> {
  const limiter = c.env.LOGIN_RATE_LIMIT;
  if (!limiter) return false;
  const ip = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const { success } = await limiter.limit({ key: `${c.var.tenant.key}:${ip}` });
  return !success;
}

const emailContext = (c: AppContext, appName: string): EmailContext =>
  ({ env: c.env, appName, host: new URL(c.req.url).host });

app.post('/login', async (c) => {
  const settings = await loadSettings(c.var.tenant);
  const appName = settings.app_name;
  if (c.var.tenant.demo || !emailEnabled(c.env)) return c.redirect('/login', 303);
  const form = await c.req.parseBody();
  const returnTo = signInReturnPath(form.return);
  const email = normalizeEmail(form.email);
  if (!email) return c.html(loginHTML(appName, returnTo, ENTER_EMAIL_MESSAGE), 400);
  if (await loginRateLimited(c)) return c.html(loginHTML(appName, returnTo, RATE_LIMITED_MESSAGE), 429);

  // After the response, so its timing can't tell an address with an account from one without.
  c.executionCtx.waitUntil(emailSignInLink(c, appName, email));
  return c.html(loginCodeHTML(appName, email, returnTo));
});

/**
 * Emails `email` a sign-in link and code, when it's a user's address and under the caps
 * (MAX_LIVE_LOGIN_LINKS, MAX_DAILY_LOGIN_LINKS); otherwise does nothing. Never throws: the
 * page can't differ either way, so a failure is said only in the log.
 */
async function emailSignInLink(c: AppContext, appName: string, email: string): Promise<void> {
  try {
    const db = c.var.db;
    const now = Math.floor(Date.now() / 1000);
    const token = generateToken();
    const code = loginCode();
    // One statement, so concurrent requests can't both pass the caps. A token's age comes from
    // its expiry (the TTL is fixed); this address's tokens older than a day go first.
    const [, inserted] = await db.batch([
      db.prepare('DELETE FROM invite_tokens WHERE email = ? AND code_hash IS NOT NULL AND expires_at < ?')
        .bind(email, now + LOGIN_LINK_TTL_SECS - DAY_SECS),
      db.prepare(
        `INSERT INTO invite_tokens (token, type, user_id, expires_at, email, code_hash)
         SELECT ?1, 'device_link', e.user_id, ?2 + ?3, e.email, ?4 FROM user_emails e
         WHERE e.email = ?5
           AND (SELECT COUNT(*) FROM invite_tokens WHERE email = ?5 AND code_hash IS NOT NULL AND expires_at >= ?2) < ?6
           AND (SELECT COUNT(*) FROM invite_tokens WHERE email = ?5 AND code_hash IS NOT NULL) < ?7`
      ).bind(token, now, LOGIN_LINK_TTL_SECS, await loginCodeHash(token, code), email, MAX_LIVE_LOGIN_LINKS, MAX_DAILY_LOGIN_LINKS),
    ]);
    if (inserted.meta.changes === 1) await sendSignInEmail(emailContext(c, appName), email, token, code, LOGIN_LINK_TTL_SECS);
  } catch (err) {
    console.error('Sign-in email failed', err);
  }
}

app.post(LOGIN_CODE_PATH, async (c) => {
  const settings = await loadSettings(c.var.tenant);
  const appName = settings.app_name;
  if (c.var.tenant.demo || !emailEnabled(c.env)) return c.redirect('/login', 303);
  const form = await c.req.parseBody();
  const returnTo = signInReturnPath(form.return);
  const email = normalizeEmail(form.email);
  if (!email) return c.html(loginHTML(appName, returnTo, ENTER_EMAIL_MESSAGE), 400);
  const code = typeof form.code === 'string' ? form.code.replace(/\s/g, '') : '';
  const wrong = (status: 400 | 429) =>
    c.html(loginCodeHTML(appName, email, returnTo, status === 429 ? RATE_LIMITED_MESSAGE : 'That code is wrong or has expired.'), status);
  if (await loginRateLimited(c)) return wrong(429);
  if (!/^\d{6}$/.test(code)) return wrong(400);

  const db = c.var.db;
  const now = Math.floor(Date.now() / 1000);
  // Each try claims one of the address's newest token's attempts before the code is compared,
  // so concurrent tries can't get past MAX_LOGIN_CODE_ATTEMPTS. It's a write whether or not
  // there's a token, so the timing doesn't say whether the address has an account.
  const row = await db.prepare(
    `UPDATE invite_tokens SET attempts = attempts + 1 WHERE id = (
       SELECT id FROM invite_tokens WHERE email = ? AND code_hash IS NOT NULL AND used = 0 AND expires_at >= ? AND attempts < ?
       ORDER BY id DESC LIMIT 1)
     RETURNING *`
  ).bind(email, now, MAX_LOGIN_CODE_ATTEMPTS).first<InviteToken>();
  const [given, expected] = await Promise.all([
    sha256(await loginCodeHash(row?.token ?? '', code)),
    sha256(row?.code_hash ?? ''),
  ]);
  if (!row || !crypto.subtle.timingSafeEqual(given, expected)) {
    // The last wrong try uses the token up, its link too.
    if (row && row.attempts >= MAX_LOGIN_CODE_ATTEMPTS) await db.prepare('UPDATE invite_tokens SET used = 1 WHERE id = ?').bind(row.id).run();
    return wrong(400);
  }

  const redeemed = await redeemJoinToken(db, row, deviceNameFromUA(c.req.header('User-Agent') ?? ''));
  if (!redeemed.ok) return wrong(400);
  c.header('Set-Cookie', sessionCookie(redeemed.session.sessionToken));
  return c.redirect(returnTo, 303);
});

// ── The demo tenant's sign-in ────────────────────────────────────────────────
//
// App Review needs a sign-in that doesn't expire (docs/mobile-app-plan.md, "Store review and
// privacy requirements"). On a demo tenant only (Tenant.demo, from the hosting config), the
// demo code in settings (demo_code) signs anyone in as the demo user (demo_user_id): typed on
// the signed-out pages here, or sent by the app's "Try the Demo" to POST /api/app/pair.

/** The return paths a sign-in (the demo code, or by email) goes back to: home, the app's connect page, or a flight. */
function signInReturnPath(raw: unknown): string {
  return typeof raw === 'string' && (raw.startsWith(APP_CONNECT_PATH + '?') || parseFlightPath(raw)) ? raw : '/';
}

/** A new session for the demo user, named deviceName, when `code` is this demo tenant's code; else null. */
async function demoSession(tenant: Tenant, code: string, deviceName: string): Promise<Redeemed | null> {
  if (!tenant.demo) return null;
  const { results } = await tenant.db.prepare(`SELECT key, value FROM settings WHERE key IN ('demo_code', 'demo_user_id')`)
    .all<{ key: string; value: string }>();
  const setting = (key: string) => results.find((r) => r.key === key)?.value ?? '';
  const expected = setting('demo_code').trim().toLowerCase();
  const userId = parseInt(setting('demo_user_id'), 10);
  if (!expected || !Number.isInteger(userId) || code.trim().toLowerCase() !== expected) return null;

  const { sessionHash, created, redeemed } = await newSession(tenant.db);
  const [, result] = await tenant.db.batch([
    tenant.db.prepare('INSERT INTO sessions (user_id, token, token_hashed, device_name) SELECT id, ?, 1, ? FROM users WHERE id = ?')
      .bind(sessionHash, deviceName, userId),
    created,
  ]);
  return redeemed(result);
}

/** The demo user's id (settings' demo_user_id), or null when it isn't set. Only meaningful on a demo tenant. */
async function demoUserId(db: D1Database): Promise<number | null> {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'demo_user_id'`).first<{ value: string }>();
  const id = parseInt(row?.value ?? '', 10);
  return Number.isInteger(id) ? id : null;
}

app.post(DEMO_SIGN_IN_PATH, async (c) => {
  if (!c.var.tenant.demo) return c.text('Not Found', 404);
  const form = await c.req.parseBody();
  const returnTo = signInReturnPath(form.return);
  const session = await demoSession(c.var.tenant, typeof form.code === 'string' ? form.code : '', deviceNameFromUA(c.req.header('User-Agent') ?? ''));
  if (!session) {
    const settings = await loadSettings(c.var.tenant);
    return c.html(demoSignInHTML(settings.app_name, returnTo, 'That isn’t the demo code.'), 401);
  }
  c.header('Set-Cookie', sessionCookie(session.sessionToken));
  return c.redirect(returnTo, 303);
});

app.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const hash = await sha256Hex(token);
    await c.var.db.prepare(
      'DELETE FROM sessions WHERE (token = ? AND token_hashed = 1) OR (token = ? AND token_hashed = 0)'
    ).bind(hash, token).run();
  }
  c.header('Set-Cookie', sessionCookie(''));
  return c.redirect('/login');
});

// ── Join routes (invite / device-link) ───────────────────────────────────────

// A device that already has a session here doesn't need another one: opening a device
// link (e.g. again, or from an old deployment's "moved" screen) just takes it to the app
// (signedInAs, below, which also handles the emailed links).

/** This browser's session, from its cookie alone, or null. */
async function cookieSession(c: AppContext): Promise<SessionLookup | null> {
  const token = getCookie(c, SESSION_COOKIE);
  return token ? lookupSession(c, token) : null;
}

const findJoinToken = (db: D1Database, token: string) =>
  db.prepare('SELECT * FROM invite_tokens WHERE token = ?').bind(token).first<InviteToken>();

type JoinRefusal = { status: 404 | 410; message: string };

const usedRefusal = (row: InviteToken): JoinRefusal => ({
  status: 410,
  message: row.type === 'invite' ? 'This invite link has already been used.' : 'This sign-in link has already been used.',
});

const INVALID_LINK: JoinRefusal = { status: 404, message: 'This link is invalid.' };

/** Why a join token (an invite or a device link) can't be redeemed now, or null if it can. */
function joinRefusal(row: InviteToken): JoinRefusal | null {
  if (row.expires_at < Math.floor(Date.now() / 1000)) {
    return { status: 410, message: 'This link has expired. Ask an admin for a new one.' };
  }
  if (row.used) return usedRefusal(row);
  return null;
}

type Redeemed = { sessionToken: string; sessionId: number; userId: number; name: string; role: string; pilotId: number | null };

/**
 * A new session's token, its hash (for the caller's INSERT), and `created`, the statement that
 * reads the session back with its user: the last of the caller's batch, so the response comes
 * from the same transaction. `redeemed` turns its result into the session, or null when the
 * batch inserted none.
 */
async function newSession(db: D1Database) {
  const sessionToken = generateToken();
  const sessionHash = await sha256Hex(sessionToken);
  const created = db.prepare(
    `SELECT s.id, s.user_id, u.name, u.role, u.pilot_id FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.token_hashed = 1`
  ).bind(sessionHash);
  const redeemed = (result: D1Result): Redeemed | null => {
    const session = result.results[0] as { id: number; user_id: number; name: string; role: string; pilot_id: number | null } | undefined;
    return session ? { sessionToken, sessionId: session.id, userId: session.user_id, name: session.name, role: session.role, pilotId: session.pilot_id } : null;
  };
  return { sessionHash, created, redeemed };
}

/**
 * Redeems a join token for a new session named deviceName: the web's POST /join/:token
 * and the app's POST /api/app/pair both sign in through here, so the two can't drift. An
 * invite also creates its account. Returns the new session, or the refusal when another
 * request redeemed the token first or it expired since joinRefusal looked.
 */
async function redeemJoinToken(db: D1Database, row: InviteToken, deviceName: string): Promise<{ ok: true; session: Redeemed } | { ok: false; refusal: JoinRefusal }> {
  const { sessionHash, created, redeemed } = await newSession(db);
  const now = Math.floor(Date.now() / 1000);

  // One D1 batch (a single transaction): the conditional consume goes first and every
  // later statement is guarded by changes() = 1, so a lost race inserts nothing and a
  // failure can't burn the link without creating the session (or the account).
  const consume = db.prepare('UPDATE invite_tokens SET used = 1 WHERE id = ? AND used = 0 AND expires_at >= ?').bind(row.id, now);
  // A token emailed to an address confirms it: the address joins the user's, through the new
  // session (so only when the redemption won). One another user holds is left with them,
  // and the sign-in goes ahead.
  const confirmEmail = row.email
    ? [db.prepare(
      `INSERT INTO user_emails (user_id, email) SELECT user_id, ? FROM sessions WHERE token = ? AND token_hashed = 1
       ON CONFLICT (email) DO NOTHING`
    ).bind(row.email, sessionHash)]
    : [];
  const batch = row.type === 'invite'
    ? await db.batch([
      consume,
      db.prepare('INSERT INTO users (name, role) SELECT ?, ? WHERE changes() = 1').bind(row.invited_name!, row.invited_role!),
      db.prepare('INSERT INTO sessions (user_id, token, token_hashed, device_name) SELECT last_insert_rowid(), ?, 1, ? WHERE changes() = 1')
        .bind(sessionHash, deviceName),
      ...confirmEmail,
      created,
    ])
    : await db.batch([
      consume,
      db.prepare('INSERT INTO sessions (user_id, token, token_hashed, device_name) SELECT ?, ?, 1, ? WHERE changes() = 1')
        .bind(row.user_id!, sessionHash, deviceName),
      ...confirmEmail,
      created,
    ]);
  const session = redeemed(batch.at(-1)!);
  // Lost: joinRefusal looks at the clock again, so a link that expired meanwhile says so.
  if (!session) return { ok: false, refusal: joinRefusal(row) ?? usedRefusal(row) };
  return { ok: true, session };
}

/**
 * Uses up an emailed device link opened by its own user's signed-in browser: the address joins
 * theirs, with no new session. 'taken' when another user got the address first (the link is
 * used up either way); 'refused' when another request used the link first or it expired
 * meanwhile.
 */
async function confirmEmailToken(db: D1Database, row: InviteToken): Promise<'confirmed' | 'taken' | 'refused'> {
  const now = Math.floor(Date.now() / 1000);
  const [consumed, added] = await db.batch([
    db.prepare('UPDATE invite_tokens SET used = 1 WHERE id = ? AND used = 0 AND expires_at >= ?').bind(row.id, now),
    db.prepare('INSERT INTO user_emails (user_id, email) SELECT ?, ? WHERE changes() = 1 ON CONFLICT (email) DO NOTHING')
      .bind(row.user_id!, row.email!),
  ]);
  if (consumed.meta.changes !== 1) return 'refused';
  return added.meta.changes === 1 ? 'confirmed' : 'taken';
}

app.get('/join/:token', async (c) => {
  const token = c.req.param('token');
  const [row, settings] = await Promise.all([findJoinToken(c.var.db, token), loadSettings(c.var.tenant)]);

  const appName = settings.app_name;
  // A "Sign in with Browser" token is only for the app that holds its verifier.
  if (!row || row.code_challenge) return c.html(joinErrorHTML(INVALID_LINK.message, appName), INVALID_LINK.status);
  const signedIn = row.type === 'device_link' ? await signedInAs(c, row) : null;
  if (signedIn === 'other') return c.redirect('/');
  const refusal = joinRefusal(row);
  if (refusal) return c.html(joinErrorHTML(refusal.message, appName), refusal.status);

  // ?from=app: the app's "Open on the Web" (Settings) sent this browser here, so it's not
  // offered the app back.
  const appLink = c.req.query('from') === 'app' || signedIn ? null : appPairLink(c.req.header('User-Agent') ?? '', new URL(c.req.url).host, token);
  if (row.type === 'invite') {
    return c.html(joinHTML('invite', row.invited_name!, token, appName, appLink));
  }

  const user = await c.var.db.prepare('SELECT name FROM users WHERE id = ?')
    .bind(row.user_id).first<{ name: string }>();
  if (!user) return c.html(joinErrorHTML('This link is no longer valid.', appName), 404);
  const kind = signedIn === 'same' ? 'confirm_email_signed_in'
    : row.code_hash ? 'sign_in'
    : row.email ? 'confirm_email'
    : 'device_link';
  return c.html(joinHTML(kind, user.name, token, appName, appLink, row.email));
});

/**
 * How a device link meets a browser that's already signed in: 'other' when the link has
 * nothing to do here (it wasn't emailed, so it only adds a device, or it's this user's own
 * /login link), 'same' when a new address's link was emailed to this browser's user (opening
 * it only confirms the address), or null: not signed
 * in, or an emailed link of another user's, which signs this browser in to that account.
 */
async function signedInAs(c: AppContext, row: InviteToken): Promise<'same' | 'other' | null> {
  const session = await cookieSession(c);
  if (!session) return null;
  if (!row.email) return 'other';
  if (session.user_id !== row.user_id) return null;
  // A /login link (its address is already the user's) has nothing to confirm either.
  return row.code_hash ? 'other' : 'same';
}

app.post('/join/:token', async (c) => {
  const [row, settings] = await Promise.all([findJoinToken(c.var.db, c.req.param('token')), loadSettings(c.var.tenant)]);

  const appName = settings.app_name;
  // A "Sign in with Browser" token is only for the app that holds its verifier.
  if (!row || row.code_challenge) return c.html(joinErrorHTML(INVALID_LINK.message, appName), INVALID_LINK.status);
  const signedIn = row.type === 'device_link' ? await signedInAs(c, row) : null;
  if (signedIn === 'other') return c.redirect('/');
  const refusal = joinRefusal(row);
  if (refusal) return c.html(joinErrorHTML(refusal.message, appName), refusal.status);

  if (signedIn === 'same') {
    const confirmed = await confirmEmailToken(c.var.db, row);
    if (confirmed === 'refused') return c.html(joinErrorHTML((joinRefusal(row) ?? usedRefusal(row)).message, appName), 410);
    if (confirmed === 'taken') return c.html(joinErrorHTML(`${row.email} is already on another account here.`, appName), 409);
    return c.redirect('/');
  }

  const redeemed = await redeemJoinToken(c.var.db, row, deviceNameFromUA(c.req.header('User-Agent') ?? ''));
  if (!redeemed.ok) return c.html(joinErrorHTML(redeemed.refusal.message, appName), redeemed.refusal.status);

  c.header('Set-Cookie', sessionCookie(redeemed.session.sessionToken));
  return c.redirect('/');
});

// The app's pairing (docs/mobile-app-plan.md, "Auth and pairing"): the same redemption as
// POST /join/:token, but the session token comes back as JSON for the app to send as a
// bearer, and the session is named after the phone rather than its User-Agent.
app.post('/api/app/pair', valid('json', PairRequest), async (c) => {
  const body = c.req.valid('json');
  const deviceName = pairedDeviceName(body.device_name, c.req.header('User-Agent') ?? '');
  // The app's X-Wingbeat-App header is recorded from its next request, not this one.
  const paired = ({ sessionToken, sessionId, userId, name, role, pilotId }: Redeemed) =>
    c.json({ token: sessionToken, me: meJson({ id: userId, name, role, pilot_id: pilotId, sessionId, device_name: deviceName }) });
  const demo = await demoSession(c.var.tenant, body.token, deviceName);
  if (demo) return paired(demo);
  const row = await findJoinToken(c.var.db, body.token);
  if (!row) return c.json({ error: INVALID_LINK.message }, INVALID_LINK.status);
  const refusal = joinRefusal(row);
  if (refusal) return c.json({ error: refusal.message }, refusal.status);
  // A "Sign in with Browser" token goes only to the app that made its challenge.
  if (row.code_challenge && !(isCodeVerifier(body.code_verifier) && await codeChallengeOf(body.code_verifier) === row.code_challenge)) {
    return c.json({ error: INVALID_LINK.message }, INVALID_LINK.status);
  }

  const redeemed = await redeemJoinToken(c.var.db, row, deviceName);
  if (!redeemed.ok) return c.json({ error: redeemed.refusal.message }, redeemed.refusal.status);
  return paired(redeemed.session);
});

/** A PKCE verifier's S256 challenge. */
async function codeChallengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await sha256(verifier)));
}

// "Sign in with Browser" (docs/mobile-app-plan.md, "Auth and pairing"): the app's auth
// session opens this page in the phone's browser, which shares Safari's cookies. A signed-in
// browser asks before connecting; the POST makes a device link bound to the app's PKCE
// challenge and sends it back to the app, which redeems it at /api/app/pair with its verifier.
app.get(APP_CONNECT_PATH, async (c) => {
  const challenge = c.req.query('challenge');
  const state = c.req.query('state');
  const [session, settings] = await Promise.all([cookieSession(c), loadSettings(c.var.tenant)]);
  const appName = settings.app_name;
  if (!isCodeChallenge(challenge) || !isConnectState(state)) {
    return c.html(joinErrorHTML('This sign-in request is invalid. Go back to the app and try again.', appName), 400);
  }
  if (!session) {
    if (c.var.tenant.demo) return c.html(demoSignInHTML(appName, APP_CONNECT_PATH + new URL(c.req.url).search));
    return c.html(appConnectSignedOutHTML(appName, APP_CONNECT_PATH + new URL(c.req.url).search, emailEnabled(c.env)));
  }
  return c.html(appConnectHTML(session.name, challenge, state, appName));
});

app.post(APP_CONNECT_PATH, async (c) => {
  const form = await c.req.parseBody();
  const { challenge, state } = form;
  const [session, settings] = await Promise.all([cookieSession(c), loadSettings(c.var.tenant)]);
  const appName = settings.app_name;
  if (!isCodeChallenge(challenge) || !isConnectState(state)) {
    return c.html(joinErrorHTML('This sign-in request is invalid. Go back to the app and try again.', appName), 400);
  }
  if (!session) return c.html(appConnectSignedOutHTML(appName, APP_CONNECT_PATH + '?' + new URLSearchParams({ challenge, state }), emailEnabled(c.env)), 401);

  // Each press makes a row, so this user's spent ones (used or expired) go first.
  const token = generateToken();
  const now = Math.floor(Date.now() / 1000);
  await c.var.db.batch([
    c.var.db.prepare('DELETE FROM invite_tokens WHERE user_id = ? AND code_challenge IS NOT NULL AND (used = 1 OR expires_at < ?)')
      .bind(session.user_id, now),
    c.var.db.prepare(
      `INSERT INTO invite_tokens (token, type, user_id, expires_at, code_challenge) VALUES (?, 'device_link', ?, ?, ?)`
    ).bind(token, session.user_id, now + DEVICE_LINK_TTL_SECS, challenge),
  ]);
  return c.redirect(appConnectCallbackUrl(token, state), 303);
});

// ── Page routes ───────────────────────────────────────────────────────────────

const dashboardPage = async (c: AppContext) => {
  const settings = await loadSettings(c.var.tenant);
  c.executionCtx.waitUntil(pollAllActive(c.var.tenant));
  return c.html(dashboardHTML(settings, c.env, c.get('cspNonce'), clientBasemaps(await queryBasemaps(c.var.db))));
};
app.get('/', dashboardPage);

// A flight's link: the dashboard, which reads the flight from the URL (init.ts).
app.get('/flights/*', (c) => (parseFlightPath(c.req.path) ? dashboardPage(c) : c.notFound()));

app.get('/analytics', async (c) => {
  const settings = await loadSettings(c.var.tenant);
  return c.html(analyticsHTML(settings, c.env, c.get('cspNonce'), clientBasemaps(await queryBasemaps(c.var.db))));
});

app.get('/location', async (c) => {
  const row = await c.var.db.prepare(
    'SELECT lat, lon FROM points ORDER BY garmin_time DESC LIMIT 1'
  ).first<{ lat: number; lon: number }>();
  if (!row) return c.text('No data', 404);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<response>\n  <lat>${row.lat}</lat>\n  <lon>${row.lon}</lon>\n</response>`;
  return c.body(xml, 200, { 'Content-Type': 'application/xml' });
});

// ── Me routes (any authenticated user) ───────────────────────────────────────

app.get('/api/me', (c) => {
  return c.json(meJson(c.get('user')));
});

app.get('/api/bootstrap', async (c) => {
  const [trackers, aircraft, pilots, overlays, basemapRows, settings] = await Promise.all([
    queryTrackers(c.var.db, c.get('user').role === 'admin'),
    queryAircraft(c.var.db),
    queryPilots(c.var.db),
    queryTileOverlays(c.var.db),
    queryBasemaps(c.var.db),
    loadSettings(c.var.tenant),
  ]);
  const { basemaps, vector_basemaps } = clientBasemaps(basemapRows);
  return c.json({
    me: meJson(c.get('user')), trackers, aircraft, pilots, overlays, basemaps, vector_basemaps,
    instance: settingsAsInstance(settings, c.env),
    api_version: API_VERSION, min_client_level: MIN_CLIENT_LEVEL,
  });
});

// Account deletion, started by the user (Settings, in the web and the app; App Review needs
// it in the app because redeeming an invite there creates an account). This signs out every
// device of theirs, this one included. On a demo tenant the demo user is shared by everyone
// who signs in with the demo code, so deleting it only signs this device out (its push
// devices go with the session) and the demo user stays.
app.delete('/api/me', async (c) => {
  const u = c.get('user');
  if (c.var.tenant.demo && u.id === await demoUserId(c.var.db)) {
    await c.var.db.prepare('DELETE FROM sessions WHERE id = ?').bind(u.sessionId).run();
    c.header('Set-Cookie', sessionCookie(''));
    return c.json({ ok: true });
  }
  const refusal = await deleteUserAccount(c.var.db, u.id);
  if (refusal) return c.json({ error: refusal.error }, refusal.status);
  c.header('Set-Cookie', sessionCookie(''));
  return c.json({ ok: true });
});

app.get('/api/me/sessions', async (c) => {
  const u = c.get('user');
  const { results } = await c.var.db.prepare(
    'SELECT id, device_name, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC'
  ).bind(u.id).all<{ id: number; device_name: string | null; created_at: number; last_seen_at: number }>();
  return c.json({ sessions: results });
});

app.patch('/api/me/sessions/:id', valid('json', SessionRenameRequest), async (c) => {
  const u = c.get('user');
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid session id' }, 400);

  const body = c.req.valid('json');
  // null or an empty name clears it (the settings UI sends '' to clear).
  const deviceName = body.device_name?.trim() || null;
  if (deviceName && deviceNameLength(deviceName) > MAX_DEVICE_NAME_LENGTH) return c.json({ error: `device_name must be 1-${MAX_DEVICE_NAME_LENGTH} characters` }, 400);

  const existing = await c.var.db.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?')
    .bind(id, u.id).first();
  if (!existing) return c.json({ error: 'Session not found' }, 404);

  await c.var.db.prepare('UPDATE sessions SET device_name = ? WHERE id = ?')
    .bind(deviceName, id).run();
  return c.json({ ok: true });
});

app.delete('/api/me/sessions/:id', async (c) => {
  const u = c.get('user');
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid session id' }, 400);

  const existing = await c.var.db.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?')
    .bind(id, u.id).first();
  if (!existing) return c.json({ error: 'Session not found' }, 404);

  await c.var.db.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

app.post('/api/me/device-link', async (c) => {
  const u = c.get('user');
  const expiresAt = Math.floor(Date.now() / 1000) + DEVICE_LINK_TTL_SECS;
  const token = generateToken();
  await c.var.db.prepare(
    `INSERT INTO invite_tokens (token, type, user_id, expires_at) VALUES (?, 'device_link', ?, ?)`
  ).bind(token, u.id, expiresAt).run();
  return c.json({ url: `/join/${token}` });
});

// ── Users' email addresses (the user's own here; an admin's for anyone, below) ──
//
// A user has any number of addresses (user_emails), and any of them signs in at /login. Adding
// one emails it a device link; the address is added when the link is opened (redeemJoinToken,
// confirmEmailToken), so every stored address is verified. Until then it's pending.

type UserEmails = {
  emails: { id: number; email: string }[];
  pending_emails: { email: string; expires_at: number }[];
};

/** Each user's addresses and pending ones (sent, not yet confirmed), for one user or all. */
async function queryUserEmails(db: D1Database, userId: number | null): Promise<Map<number, UserEmails>> {
  const now = Math.floor(Date.now() / 1000);
  const [emails, pending] = await Promise.all([
    db.prepare('SELECT id, user_id, email FROM user_emails WHERE ?1 IS NULL OR user_id = ?1 ORDER BY id')
      .bind(userId).all<{ id: number; user_id: number; email: string }>(),
    // An address confirmed meanwhile (by another link to it) isn't pending.
    db.prepare(
      `SELECT t.user_id, t.email, MAX(t.expires_at) AS expires_at FROM invite_tokens t
       WHERE t.type = 'device_link' AND t.email IS NOT NULL AND t.code_hash IS NULL AND t.used = 0 AND t.expires_at >= ?1
         AND (?2 IS NULL OR t.user_id = ?2)
         AND NOT EXISTS (SELECT 1 FROM user_emails e WHERE e.email = t.email AND e.user_id = t.user_id)
       GROUP BY t.user_id, t.email ORDER BY MIN(t.id)`
    ).bind(now, userId).all<{ user_id: number; email: string; expires_at: number }>(),
  ]);
  const byUser = new Map<number, UserEmails>();
  const of = (id: number) => {
    let entry = byUser.get(id);
    if (!entry) byUser.set(id, entry = { emails: [], pending_emails: [] });
    return entry;
  };
  for (const { id, user_id, email } of emails.results) of(user_id).emails.push({ id, email });
  for (const { user_id, email, expires_at } of pending.results) of(user_id).pending_emails.push({ email, expires_at });
  return byUser;
}

const NO_EMAILS: UserEmails = { emails: [], pending_emails: [] };

/**
 * Sends an email carrying the join token, and deletes the token when sending fails, so an
 * address or invite isn't left pending with a link nobody got. True when it failed (logged).
 */
async function sendOrDropToken(db: D1Database, token: string, send: () => Promise<void>): Promise<boolean> {
  try {
    await send();
    return false;
  } catch (err) {
    console.error('Email failed', err);
    await db.prepare('DELETE FROM invite_tokens WHERE token = ?').bind(token).run();
    return true;
  }
}

/**
 * Emails `raw` a link that adds it to the user's addresses (and signs in the device that opens
 * it). Sending it again sends another link (the earlier one still works), up to
 * MAX_PENDING_EMAIL_LINKS unopened in all, so the form can't email an address without end.
 */
async function addUserEmail(c: AppContext, user: { id: number; name: string }, raw: string) {
  if (!emailEnabled(c.env)) return c.json({ error: 'This instance doesn’t send email' }, 400);
  const email = normalizeEmail(raw);
  if (!email) return c.json({ error: 'Enter an email address' }, 400);
  const db = c.var.db;
  const now = Math.floor(Date.now() / 1000);
  // The user's unopened confirmation links: their other addresses, and the links in all.
  const pendingSql = `SELECT COUNT(DISTINCT CASE WHEN email != ?2 THEN email END) AS addresses, COUNT(*) AS links FROM invite_tokens
       WHERE user_id = ?1 AND email IS NOT NULL AND code_hash IS NULL AND used = 0 AND expires_at >= ?3
         AND NOT EXISTS (SELECT 1 FROM user_emails e WHERE e.email = invite_tokens.email)`;
  const [owner, pending] = await Promise.all([
    db.prepare('SELECT user_id FROM user_emails WHERE email = ?').bind(email).first<{ user_id: number }>(),
    db.prepare(pendingSql).bind(user.id, email, now).first<{ addresses: number; links: number }>(),
  ]);
  if (owner) {
    return c.json({ error: owner.user_id === user.id ? 'That address is already on this account' : ADDRESS_TAKEN_MESSAGE }, 409);
  }
  if ((pending?.addresses ?? 0) >= MAX_PENDING_EMAILS) {
    return c.json({ error: `${MAX_PENDING_EMAILS} addresses are already waiting to be confirmed` }, 429);
  }
  if ((pending?.links ?? 0) >= MAX_PENDING_EMAIL_LINKS) return c.json({ error: TOO_MANY_PENDING_MESSAGE }, 429);

  const token = generateToken();
  const expiresAt = now + EMAIL_LINK_TTL_SECS;
  // The caps again, in the insert itself, so concurrent requests can't both pass them.
  const { meta } = await db.prepare(
    `INSERT INTO invite_tokens (token, type, user_id, expires_at, email)
     SELECT ?4, 'device_link', ?1, ?5, ?2 FROM (${pendingSql}) WHERE addresses < ?6 AND links < ?7`
  ).bind(user.id, email, now, token, expiresAt, MAX_PENDING_EMAILS, MAX_PENDING_EMAIL_LINKS).run();
  if (meta.changes !== 1) return c.json({ error: TOO_MANY_PENDING_MESSAGE }, 429);
  const settings = await loadSettings(c.var.tenant);
  const failed = await sendOrDropToken(db, token, () =>
    sendConfirmEmail(emailContext(c, settings.app_name), email, token, user.name, EMAIL_LINK_TTL_SECS));
  if (failed) return c.json({ error: 'The email couldn’t be sent. Try again later.' }, 502);
  return c.json({ ok: true, pending_email: { email, expires_at: expiresAt } });
}

/**
 * Removes one of a user's addresses (by its id); it no longer signs in. Its unopened links go
 * too: a /login code sent to it, or a confirmation link that would add it back.
 */
async function removeUserEmail(c: AppContext, userId: number) {
  const id = parseInt(c.req.param('emailId') ?? '', 10);
  if (isNaN(id)) return c.json({ error: 'Invalid email id' }, 400);
  const db = c.var.db;
  const [, removed] = await db.batch([
    db.prepare(
      `DELETE FROM invite_tokens WHERE user_id = ?2 AND used = 0
         AND email = (SELECT email FROM user_emails WHERE id = ?1 AND user_id = ?2)`
    ).bind(id, userId),
    db.prepare('DELETE FROM user_emails WHERE id = ? AND user_id = ?').bind(id, userId),
  ]);
  if (removed.meta.changes === 0) return c.json({ error: 'Email not found' }, 404);
  return c.json({ ok: true });
}

app.get('/api/me/emails', async (c) => {
  const u = c.get('user');
  return c.json((await queryUserEmails(c.var.db, u.id)).get(u.id) ?? NO_EMAILS);
});

app.post('/api/me/emails', valid('json', EmailAddRequest), (c) => addUserEmail(c, c.get('user'), c.req.valid('json').email));

app.delete('/api/me/emails/:emailId', (c) => removeUserEmail(c, c.get('user').id));

app.post('/api/me/ping', async (c) => {
  const u = c.get('user');
  await c.var.db.prepare(
    'UPDATE sessions SET last_seen_at = unixepoch() WHERE id = ?'
  ).bind(u.sessionId).run();
  return c.json({ ok: true });
});

// ── Push routes (any authenticated user): this device's push token and subscriptions ──

// Registers this session's device for push. The same token again is a no-op; a session keeps
// one token (a reinstall's new one replaces it), and a token belongs to one session of a user (the
// newest to register it), which takes over the older session's subscriptions unless it has its own.
app.post('/api/me/push-devices', valid('json', PushDeviceRequest), async (c) => {
  const u = c.get('user');
  const { kind, token, time_sensitive } = c.req.valid('json');
  const db = c.var.db;
  // Left out (an app from before the setting): the stored choice stays.
  const timeSensitive = time_sensitive ? JSON.stringify([...new Set(time_sensitive)]) : null;
  await db.batch([
    db.prepare('DELETE FROM push_devices WHERE session_id = ? AND endpoint != ?').bind(u.sessionId, token),
    // The same phone under an older session of this user (paired again without signing out):
    // its subscriptions come along, and its device row goes, or it would get every push twice.
    // A session with none can't be told from one that turned everything off, but the older
    // device row is gone after the first takeover, so this only fills a new session once.
    db.prepare(`INSERT INTO push_session_subscriptions (session_id, tracker_id, event)
                SELECT DISTINCT ?1, ps.tracker_id, ps.event FROM push_session_subscriptions ps
                JOIN push_devices d ON d.session_id = ps.session_id
                JOIN sessions s ON s.id = ps.session_id
                WHERE d.endpoint = ?2 AND s.id != ?1 AND s.user_id = ?3
                  AND NOT EXISTS (SELECT 1 FROM push_session_subscriptions WHERE session_id = ?1)`)
      .bind(u.sessionId, token, u.id),
    db.prepare(`DELETE FROM push_devices WHERE endpoint = ? AND session_id != ?
                AND session_id IN (SELECT id FROM sessions WHERE user_id = ?)`).bind(token, u.sessionId, u.id),
    db.prepare(`INSERT INTO push_devices (session_id, kind, endpoint, time_sensitive) VALUES (?, ?, ?, ?)
                ON CONFLICT (session_id, endpoint) DO UPDATE SET time_sensitive = COALESCE(excluded.time_sensitive, time_sensitive)`)
      .bind(u.sessionId, kind, token, timeSensitive),
  ]);
  const row = await db.prepare('SELECT id FROM push_devices WHERE session_id = ? AND endpoint = ?')
    .bind(u.sessionId, token).first<{ id: number }>();
  return c.json({ id: row!.id });
});

async function pushSubscriptionsOf(db: D1Database, sessionId: number) {
  const { results } = await db.prepare(
    'SELECT tracker_id, event FROM push_session_subscriptions WHERE session_id = ? ORDER BY event, tracker_id'
  ).bind(sessionId).all<{ tracker_id: number | null; event: string }>();
  return { subscriptions: results };
}

app.get('/api/me/push-subscriptions', async (c) => {
  return c.json(await pushSubscriptionsOf(c.var.db, c.get('user').sessionId));
});

// Replaces this session's subscriptions. A tracker's must name one that exists; alerts are for no
// tracker in particular.
app.put('/api/me/push-subscriptions', valid('json', PushSubscriptionsRequest), async (c) => {
  const u = c.get('user');
  const db = c.var.db;
  const { subscriptions } = c.req.valid('json');
  if (subscriptions.some((s) => s.event === 'alerts' && s.tracker_id !== null)) {
    return c.json({ error: 'alerts subscriptions are for every tracker (tracker_id null)' }, 400);
  }
  const trackerIds = [...new Set(subscriptions.map((s) => s.tracker_id).filter((id): id is number => id !== null))];
  if (trackerIds.length > 0) {
    const known = new Set((await queryTrackers(db, false)).map((t) => t.id));
    if (trackerIds.some((id) => !known.has(id))) return c.json({ error: 'Tracker not found' }, 404);
  }
  await db.batch([
    db.prepare('DELETE FROM push_session_subscriptions WHERE session_id = ?').bind(u.sessionId),
    ...subscriptions.map((s) => db.prepare(
      'INSERT INTO push_session_subscriptions (session_id, tracker_id, event) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
    ).bind(u.sessionId, s.tracker_id, s.event)),
  ]);
  return c.json(await pushSubscriptionsOf(db, u.sessionId));
});

// ── User management routes (admin only) ──────────────────────────────────────

app.get('/api/users', requireAdmin, async (c) => {
  const { results } = await c.var.db.prepare(`
    SELECT u.id, u.name, u.role, u.is_env_admin, u.pilot_id, u.created_at,
           COUNT(s.id) AS device_count
    FROM users u
    LEFT JOIN sessions s ON s.user_id = u.id
    GROUP BY u.id
    ORDER BY u.created_at ASC
  `).all<{ id: number; name: string; role: string; is_env_admin: number; pilot_id: number | null; created_at: number; device_count: number }>();
  const emails = await queryUserEmails(c.var.db, null);
  return c.json({ users: results.map((u) => ({ ...u, ...(emails.get(u.id) ?? NO_EMAILS) })) });
});

app.post('/api/users/:id/emails', requireAdmin, valid('json', EmailAddRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid user id' }, 400);
  const user = await c.var.db.prepare('SELECT id, name FROM users WHERE id = ?').bind(id).first<{ id: number; name: string }>();
  if (!user) return c.json({ error: 'User not found' }, 404);
  return addUserEmail(c, user, c.req.valid('json').email);
});

app.delete('/api/users/:id/emails/:emailId', requireAdmin, (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid user id' }, 400);
  return removeUserEmail(c, id);
});

// Links a user to the pilot they are (or unlinks them, with null): the app opens a linked
// user's own duty log first. A pilot links to one user at most (the users_pilot index).
app.patch('/api/users/:id', requireAdmin, valid('json', UserUpdateRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid user id' }, 400);
  const body = c.req.valid('json');
  if (body.pilot_id === undefined) return c.json({ error: 'Nothing to update' }, 400);
  const db = c.var.db;
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) return c.json({ error: 'User not found' }, 404);
  if (body.pilot_id !== null) {
    const pilot = await db.prepare('SELECT id FROM pilots WHERE id = ?').bind(body.pilot_id).first();
    if (!pilot) return c.json({ error: 'Pilot not found' }, 404);
  }
  // The check is part of the UPDATE, so two admins linking one pilot at once get a 409, not
  // the index's error.
  const { meta } = await db.prepare(
    'UPDATE users SET pilot_id = ?1 WHERE id = ?2 AND (?1 IS NULL OR NOT EXISTS (SELECT 1 FROM users WHERE pilot_id = ?1 AND id != ?2))'
  ).bind(body.pilot_id, id).run();
  if (meta.changes === 0) {
    const other = await db.prepare('SELECT name FROM users WHERE pilot_id = ? AND id != ?')
      .bind(body.pilot_id, id).first<{ name: string }>();
    return c.json({ error: `That pilot is already linked to ${other?.name ?? 'another user'}` }, 409);
  }
  return c.json({ ok: true });
});

/**
 * Deletes a user, which cascades to their sessions and device links; their flights, duty
 * days and corrections are the operator's and stay, and edit_history keeps their name.
 * Refuses the env-configured admin and the last admin. The last-admin check is part of the
 * DELETE, so two admins removed at once (by each other, or by themselves) can't leave none.
 * Shared by DELETE /api/users/:id and DELETE /api/me.
 */
async function deleteUserAccount(db: D1Database, id: number): Promise<{ error: string; status: 400 | 404 | 409 } | null> {
  const { meta } = await db.prepare(
    `DELETE FROM users WHERE id = ?1 AND is_env_admin = 0
       AND (role != 'admin' OR (SELECT COUNT(*) FROM users WHERE role = 'admin' AND id != ?1) > 0)`
  ).bind(id).run();
  // D1 counts the rows the delete cascades to as well.
  if (meta.changes > 0) return null;
  // Refused, or already gone (another device's DELETE /api/me, say): read which.
  const target = await db.prepare('SELECT is_env_admin FROM users WHERE id = ?').bind(id).first<{ is_env_admin: number }>();
  if (!target) return { error: 'User not found', status: 404 };
  if (target.is_env_admin) return { error: 'The shared account cannot be deleted', status: 400 };
  return { error: 'Cannot delete the last admin. Make another user an admin first.', status: 409 };
}

app.delete('/api/users/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid user id' }, 400);
  if (id === c.get('user').id) return c.json({ error: 'You cannot delete your own account' }, 400);

  const refusal = await deleteUserAccount(c.var.db, id);
  if (refusal) return c.json({ error: refusal.error }, refusal.status);
  return c.json({ ok: true });
});

// ── Invite management routes (admin only) ─────────────────────────────────────

app.get('/api/invites', requireAdmin, async (c) => {
  const now = Math.floor(Date.now() / 1000);
  const { results } = await c.var.db.prepare(`
    SELECT id, token, invited_name, invited_role, expires_at, email
    FROM invite_tokens
    WHERE type = 'invite' AND used = 0 AND expires_at > ?
    ORDER BY id DESC
  `).bind(now).all<{ id: number; token: string; invited_name: string; invited_role: string; expires_at: number; email: string | null }>();
  return c.json({ invites: results });
});

app.post('/api/invites', requireAdmin, valid('json', InviteRequest), async (c) => {
  const body = c.req.valid('json');
  const name = body.name?.trim() ?? '';
  if (name.length < 1 || name.length > 100) return c.json({ error: 'name must be 1-100 characters' }, 400);
  if (body.role !== 'admin' && body.role !== 'viewer') {
    return c.json({ error: 'role must be admin or viewer' }, 400);
  }
  const expiresInHours = body.expires_in_hours ?? 7 * 24;
  if (!Number.isFinite(expiresInHours) || expiresInHours < 1 || expiresInHours > 720) {
    return c.json({ error: 'expires_in_hours must be a number from 1 to 720' }, 400);
  }
  // A blank email is none: the admin copies the link, as without email.
  const rawEmail = body.email?.trim() ?? '';
  const email = rawEmail ? normalizeEmail(rawEmail) : null;
  if (rawEmail && !email) return c.json({ error: 'Enter an email address, or leave it blank' }, 400);
  if (email && !emailEnabled(c.env)) return c.json({ error: 'This instance doesn’t send email' }, 400);
  const db = c.var.db;
  if (email && await db.prepare('SELECT 1 FROM user_emails WHERE email = ?').bind(email).first()) {
    return c.json({ error: ADDRESS_TAKEN_MESSAGE }, 409);
  }
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + Math.floor(expiresInHours * 3600);
  const token = generateToken();
  await db.prepare(
    `INSERT INTO invite_tokens (token, type, invited_name, invited_role, expires_at, email) VALUES (?, 'invite', ?, ?, ?, ?)`
  ).bind(token, name, body.role, expiresAt, email).run();
  if (email) {
    const settings = await loadSettings(c.var.tenant);
    const failed = await sendOrDropToken(db, token, () =>
      sendInviteEmail(emailContext(c, settings.app_name), email, token, name, c.get('user').name, expiresAt - now));
    if (failed) {
      return c.json({ error: 'The email couldn’t be sent. Try again later, or leave the email blank and share the link.' }, 502);
    }
  }
  return c.json({ url: `/join/${token}`, token, emailed: !!email });
});

app.delete('/api/invites/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid invite id' }, 400);
  const existing = await c.var.db.prepare(`SELECT id FROM invite_tokens WHERE id = ? AND type = 'invite'`)
    .bind(id).first();
  if (!existing) return c.json({ error: 'Invite not found' }, 404);
  await c.var.db.prepare('DELETE FROM invite_tokens WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// ── Live data routes ──────────────────────────────────────────────────────────

app.get('/api/flights', async (c) => {
  const trackerId = await resolveTrackerId(c.var.tenant, c.req.query('tracker'));
  if (trackerId === null) return c.json({ flights: [], total: 0, page: 1, limit: 20 });

  const rawPage  = parseInt(c.req.query('page')  ?? '1',  10);
  const rawLimit = parseInt(c.req.query('limit') ?? '20', 10);
  const page  = Math.max(1,   isNaN(rawPage)  ? 1  : rawPage);
  const limit = Math.min(200, Math.max(1, isNaN(rawLimit) ? 20 : rawLimit));
  const offset = (page - 1) * limit;

  const [flightsResult, totalResult] = await Promise.all([
    c.var.db.prepare(
      `SELECT id, tracker_id, start_time, end_time, point_count, max_speed_kmh, notes, origin_label, destination_label
       FROM flights WHERE tracker_id = ? ORDER BY start_time DESC LIMIT ? OFFSET ?`
    ).bind(trackerId, limit, offset).all<Flight>(),
    c.var.db.prepare('SELECT COUNT(*) as count FROM flights WHERE tracker_id = ?').bind(trackerId).first<{ count: number }>(),
  ]);

  c.header('Cache-Control', 'private, max-age=60');
  return c.json({
    flights: flightsResult.results,
    total: totalResult?.count ?? 0,
    page,
    limit,
  });
});

app.get('/api/flights/:id/points', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid flight id' }, 400);

  const result = await c.var.db.prepare(
    `SELECT p.lon, p.lat, p.elevation_m, p.velocity_kmh, p.course_deg, p.garmin_time
     FROM points p
     JOIN point_flights pf ON pf.point_id = p.id
     WHERE pf.flight_id = ?
     ORDER BY p.garmin_time ASC`
  ).bind(id).all<{ lon: number; lat: number; elevation_m: number | null; velocity_kmh: number | null; course_deg: number | null; garmin_time: number }>();

  if (result.results.length === 0) return c.json({ error: 'Flight not found' }, 404);

  const coordinates = result.results.map((r) => [r.lon, r.lat]);
  const point_data = result.results.map((r) => ({
    velocity_kmh: r.velocity_kmh,
    elevation_m: r.elevation_m,
    garmin_time: r.garmin_time,
    course_deg: r.course_deg,
  }));

  return c.json({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates },
    properties: { flight_id: id, point_count: result.results.length, point_data },
  });
});

app.post('/api/refresh', async (c) => {
  const trackerParam = c.req.query('tracker');
  if (trackerParam) {
    const trackerId = parseInt(trackerParam, 10);
    if (!isNaN(trackerId)) {
      const row = await c.var.db.prepare(
        'SELECT name, source_url, assigned_aircraft, assigned_pilot, credentials FROM trackers WHERE id = ?'
      ).bind(trackerId).first<{ name: string; source_url: string; assigned_aircraft: string | null; assigned_pilot: number | null; credentials: string | null }>();
      if (row) {
        await maybePoll(c.var.tenant, { id: trackerId, ...row }, { intervalSeconds: 30, throttleKey: 'last_quick_poll' });
      }
    }
  } else {
    await pollAllActive(c.var.tenant, { intervalSeconds: 30, throttleKey: 'last_quick_poll' });
  }
  return c.json({ ok: true });
});

// How far back GET /api/flights/complete's ground_trail reaches.
const GROUND_TRAIL_S = 12 * 60 * 60;

app.get('/api/flights/complete', async (c) => {
  const trackerId = await resolveTrackerId(c.var.tenant, c.req.query('tracker'));
  if (trackerId === null) return c.json({ last_polled: null, live_label: null, geocode_pending: false, flights: [], warning: 'no_active_trackers' });

  // Freshness-passive: the every-minute cron owns Garmin polling (≤60s staleness
  // floor), so this handler only reads what's already in D1. Client tabs hitting
  // this on their 30/60s loop must not each pay a maybePoll claim attempt.
  const since = parseInt(c.req.query('since') ?? '0', 10) || 0;

  const [livePoint, pollState, groundTrail] = await Promise.all([
    c.var.db.prepare(
      `SELECT lat, lon, elevation_m, velocity_kmh, course_deg, garmin_time, location_label
       FROM points WHERE tracker_id = ? ORDER BY garmin_time DESC LIMIT 1`
    ).bind(trackerId).first<Pick<Point, 'lat' | 'lon' | 'elevation_m' | 'velocity_kmh' | 'course_deg' | 'garmin_time' | 'location_label'>>(),
    c.var.db.prepare(
      'SELECT last_polled FROM poll_state WHERE tracker_id = ?'
    ).bind(trackerId).first<{ last_polled: number }>(),
    // The ground trail: the points since the tracker's last flight ended (a walk from the
    // landing spot, say), from the last GROUND_TRAIL_S only. Not since-gated like the
    // flights: it's small and replaced whole on every poll.
    //
    // It also starts after the tracker's newest fast point, so it's empty while airborne
    // even when the flights lag the points: a poll stores new points before segmenting
    // them, and runSegmentation deletes the in-progress flight before writing it again
    // (meanwhile the last flight's end is the previous landing).
    c.var.db.prepare(
      `SELECT garmin_time AS t, lat, lon, velocity_kmh AS v, elevation_m AS e, course_deg AS c
       FROM points
       WHERE tracker_id = ?1
         AND garmin_time > (SELECT MAX(end_time) FROM flights WHERE tracker_id = ?1)
         AND garmin_time > unixepoch() - ?2
         AND garmin_time > COALESCE((
           SELECT garmin_time FROM points
           WHERE tracker_id = ?1 AND velocity_kmh >= ?3 AND garmin_time > unixepoch() - ?2
           ORDER BY garmin_time DESC LIMIT 1), 0)
       ORDER BY garmin_time ASC`
    ).bind(trackerId, GROUND_TRAIL_S, SPEED_THRESHOLD_KMH).all<FlightPoint>(),
  ]);

  const { refPoint, fromNamedPoint } = await resolveRefPoint(c.var.tenant, trackerId, livePoint?.lat, livePoint?.lon);
  const liveLabel = computeLiveLabel(livePoint, refPoint);

  let geocodePending = false;
  if (!fromNamedPoint && refPoint && livePoint?.lat != null && livePoint?.lon != null) {
    const distMiles = haversineMiles(livePoint.lat, livePoint.lon, refPoint.place_lat, refPoint.place_lon);
    if (distMiles > 5) {
      geocodePending = true;
    }
  }

  interface CompleteRow {
    fid: number; start_time: number; end_time: number | null; modified_at: number;
    tracker_id: number;
    aircraft_tail: string | null; pilot_id: number | null; pilot_name: string | null;
    origin_label: string | null; destination_label: string | null;
    start_lat: number | null; start_lon: number | null;
    end_lat: number | null; end_lon: number | null;
    t: number; lat: number; lon: number;
    v: number | null; e: number | null; c: number | null;
  }
  const { results: rows } = await c.var.db.prepare(`
    SELECT
      f.id AS fid, f.tracker_id, f.start_time, f.end_time, f.modified_at,
      f.aircraft_tail, f.pilot_id, pi.name AS pilot_name,
      f.origin_label, f.destination_label,
      sp.lat AS start_lat, sp.lon AS start_lon,
      ep.lat AS end_lat,  ep.lon AS end_lon,
      p.garmin_time AS t, p.lat, p.lon,
      p.velocity_kmh AS v, p.elevation_m AS e, p.course_deg AS c
    FROM flights f
    LEFT JOIN pilots pi ON pi.id = f.pilot_id
    JOIN points sp ON sp.garmin_time = f.start_time AND sp.tracker_id = f.tracker_id
    LEFT JOIN points ep ON ep.garmin_time = f.end_time AND ep.tracker_id = f.tracker_id
    JOIN point_flights pf ON pf.flight_id = f.id
    JOIN points p ON p.id = pf.point_id
    WHERE f.tracker_id = ? AND f.modified_at > ?
    ORDER BY f.modified_at ASC, f.id ASC, p.garmin_time ASC
  `).bind(trackerId, since).all<CompleteRow>();

  const flightMap = new Map<number, FlightRecord>();
  for (const row of rows) {
    if (!flightMap.has(row.fid)) {
      flightMap.set(row.fid, {
        id: row.fid,
        tracker_id: row.tracker_id,
        start_time: row.start_time,
        end_time: row.end_time,
        modified_at: row.modified_at,
        aircraft_tail: row.aircraft_tail,
        pilot_id: row.pilot_id,
        pilot_name: row.pilot_name,
        origin_label: row.origin_label,
        destination_label: row.destination_label,
        start_lat: row.start_lat,
        start_lon: row.start_lon,
        end_lat: row.end_lat,
        end_lon: row.end_lon,
        points: [],
      });
    }
    (flightMap.get(row.fid) as FlightRecord).points.push({
      t: row.t, lat: row.lat, lon: row.lon, v: row.v, e: row.e, c: row.c,
    } as FlightPoint);
  }

  const allFlights = Array.from(flightMap.values());
  const lastModifiedAt = allFlights.length > 0
    ? allFlights.reduce((max, f) => Math.max(max, f.modified_at), 0)
    : null;

  return c.json({
    last_polled: pollState?.last_polled ?? null,
    live_label: liveLabel,
    geocode_pending: geocodePending,
    // The newest point of any kind (the status card's GPS time), and the ground trail.
    last_point_time: livePoint?.garmin_time ?? null,
    ground_trail: groundTrail.results,
    flights: allFlights,
    last_modified_at: lastModifiedAt,
  });
});

// ── Tracker management routes ─────────────────────────────────────────────────

app.get('/api/trackers', async (c) => {
  return c.json({ trackers: await queryTrackers(c.var.db, c.get('user').role === 'admin') });
});

app.post('/api/trackers', requireAdmin, valid('json', TrackerCreateRequest), async (c) => {
  const body = c.req.valid('json');
  const { name, type, source_url } = body;

  if (!name || !type || !source_url) {
    return c.json({ error: 'name, type, and source_url are required' }, 400);
  }
  const urlCheck = checkPublicHttpsUrl(source_url, { ownHost: c.var.tenant.host });
  if (!urlCheck.ok) return c.json({ error: `source_url: ${urlCheck.error}` }, 400);

  let credJson: string | null = null;
  if (body.credentials) {
    if (type === 'inreach' && Object.keys(body.credentials).some(k => k !== 'password')) {
      return c.json({ error: 'Invalid credentials for inreach tracker' }, 400);
    }
    credJson = JSON.stringify(body.credentials);
  }

  const assigned_aircraft = body.assigned_aircraft ?? null;
  const assigned_pilot = body.assigned_pilot ?? null;

  const result = await c.var.db.prepare(
    'INSERT INTO trackers (name, type, source_url, credentials, assigned_aircraft, assigned_pilot) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(name, type, source_url.trim(), credJson, assigned_aircraft, assigned_pilot).run();

  const id = result.meta.last_row_id as number;
  await c.var.db.prepare(
    'INSERT INTO poll_state (tracker_id, last_polled, last_quick_poll) VALUES (?, 0, 0)'
  ).bind(id).run();

  invalidateTrackerCache(c.var.tenant.key);
  return c.json({ ok: true, id, mapshare_url: type === 'inreach' ? mapshareUrl(source_url.trim()) : null });
});

app.put('/api/trackers/:id', requireAdmin, valid('json', TrackerUpdateRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);

  const existing = await c.var.db.prepare('SELECT id, type, source_url FROM trackers WHERE id = ? AND deleted = 0')
    .bind(id).first<{ id: number; type: string; source_url: string }>();
  if (!existing) return c.json({ error: 'Tracker not found' }, 404);

  const body = c.req.valid('json');

  const sets: string[] = [];
  const vals: (string | number | null)[] = [];

  if (body.name !== undefined) { sets.push('name = ?'); vals.push(body.name); }
  let credentialsCleared = false;
  let newSourceUrl = existing.source_url;
  if (body.source_url !== undefined) {
    const urlCheck = checkPublicHttpsUrl(body.source_url, { ownHost: c.var.tenant.host });
    if (!urlCheck.ok) return c.json({ error: `source_url: ${urlCheck.error}` }, 400);
    sets.push('source_url = ?'); vals.push(body.source_url.trim());
    newSourceUrl = body.source_url.trim();
    // The stored access code is sent as Basic auth to source_url, so it's bound to the
    // origin it was entered for: moving the feed to another origin without supplying a
    // password drops it rather than handing it to the new host.
    let oldOrigin: string | null = null;
    try { oldOrigin = new URL(existing.source_url).origin; } catch { /* unparseable: treat as changed */ }
    if (oldOrigin !== urlCheck.url.origin && !Object.prototype.hasOwnProperty.call(body, 'credentials')) {
      sets.push('credentials = NULL');
      credentialsCleared = true;
    }
  }
  if (body.active !== undefined) { sets.push('active = ?'); vals.push(body.active ? 1 : 0); }
  if (Object.prototype.hasOwnProperty.call(body, 'assigned_aircraft')) { sets.push('assigned_aircraft = ?'); vals.push(body.assigned_aircraft ?? null); }
  if (Object.prototype.hasOwnProperty.call(body, 'assigned_pilot')) { sets.push('assigned_pilot = ?'); vals.push(body.assigned_pilot ?? null); }
  if (Object.prototype.hasOwnProperty.call(body, 'credentials')) { sets.push('credentials = ?'); vals.push(body.credentials ? JSON.stringify(body.credentials) : null); }

  if (sets.length === 0) return c.json({ error: 'Nothing to update' }, 400);

  vals.push(id);
  await c.var.db.prepare(`UPDATE trackers SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...vals).run();

  invalidateTrackerCache(c.var.tenant.key);
  return c.json({
    ok: true,
    mapshare_url: existing.type === 'inreach' ? mapshareUrl(newSourceUrl) : null,
    ...(credentialsCleared ? { credentials_cleared: true } : {}),
  });
});

app.delete('/api/trackers/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);

  const existing = await c.var.db.prepare('SELECT id FROM trackers WHERE id = ? AND deleted = 0')
    .bind(id).first();
  if (!existing) return c.json({ error: 'Tracker not found' }, 404);

  await c.var.db.prepare('UPDATE trackers SET deleted = 1, active = 0 WHERE id = ?')
    .bind(id).run();

  invalidateTrackerCache(c.var.tenant.key);
  return c.json({ ok: true });
});

// Fetches a feed without storing anything, for the tracker form's "Test feed" button.
app.post('/api/trackers/test-feed', requireAdmin, valid('json', TestFeedRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.source_url) return c.json({ error: 'source_url is required' }, 400);
  const urlCheck = checkPublicHttpsUrl(body.source_url, { ownHost: c.var.tenant.host });
  if (!urlCheck.ok) return c.json({ error: `source_url: ${urlCheck.error}` }, 400);
  // Only the access code typed into the form is used; the stored one is never sent to a
  // URL the admin is merely trying out.
  const credentials = body.credentials ? JSON.stringify(body.credentials) : null;
  try {
    return c.json({ ok: true, ...await testFeed(c.var.tenant.host, body.source_url, credentials) });
  } catch (err) {
    return c.json({ ok: false, error: String(err instanceof Error ? err.message : err) });
  }
});

// History import for tenant admins (the operator-only /api/admin/backfill does the same
// thing). Garmin returns everything from d1 onward in one response, so the client imports
// in windows (d1..d2, oldest first) and then drains geocoding a dozen boundary points at a
// time, paced for the public Overpass API. Backfills never send notifications.
app.post('/api/trackers/:id/import', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);
  const fromDate = parseDateParam(c.req.query('d1'));
  if (!fromDate) return c.json({ error: 'd1 must be a date (YYYY-MM-DD)' }, 400);
  const d2 = c.req.query('d2');
  const toDate = d2 ? parseDateParam(d2) : undefined;
  if (toDate === null) return c.json({ error: 'd2 must be a date (YYYY-MM-DD)' }, 400);
  const exists = await c.var.db.prepare('SELECT id FROM trackers WHERE id = ? AND deleted = 0').bind(id).first();
  if (!exists) return c.json({ error: 'Tracker not found' }, 404);
  try {
    const inserted = await pollAllActiveForce(c.var.tenant, id, fromDate, { toDate, updateLastPolled: false });
    return c.json({ ok: true, inserted });
  } catch (err) {
    console.error(`History import failed for tracker ${id}:`, String(err));
    return c.json({ error: String(err) }, 502);
  }
});

app.post('/api/trackers/:id/geocode', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);
  await geocodePendingPoints(c.var.tenant, id, 12);
  return c.json({ ok: true, remaining: await countUnlabeledFlights(c.var.db, id) });
});

// Points are stamped with the tracker's assignment at ingest, so anything polled (or
// backfilled) before an aircraft/pilot was assigned stays unassigned. These two routes let
// the settings UI offer to carry a new assignment over to that data. Only NULLs are
// touched, so deliberate per-flight reassignments are left alone.
app.get('/api/trackers/:id/unassigned', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);
  const row = await c.var.db.prepare(`
    SELECT
      COALESCE(SUM(aircraft_tail IS NULL), 0) AS without_aircraft,
      COALESCE(SUM(pilot_id IS NULL), 0) AS without_pilot
    FROM flights WHERE tracker_id = ?
  `).bind(id).first<{ without_aircraft: number; without_pilot: number }>();
  return c.json({ without_aircraft: row?.without_aircraft ?? 0, without_pilot: row?.without_pilot ?? 0 });
});

app.post('/api/trackers/:id/apply-assignment', requireAdmin, valid('json', ApplyAssignmentRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid tracker id' }, 400);
  const tracker = await c.var.db.prepare(
    'SELECT assigned_aircraft, assigned_pilot FROM trackers WHERE id = ? AND deleted = 0'
  ).bind(id).first<{ assigned_aircraft: string | null; assigned_pilot: number | null }>();
  if (!tracker) return c.json({ error: 'Tracker not found' }, 404);

  const body = c.req.valid('json');
  const stmts: D1PreparedStatement[] = [];
  if (body.aircraft && tracker.assigned_aircraft) {
    stmts.push(
      c.var.db.prepare('UPDATE flights SET aircraft_tail = ?, modified_at = unixepoch() WHERE tracker_id = ? AND aircraft_tail IS NULL RETURNING id')
        .bind(tracker.assigned_aircraft, id),
      c.var.db.prepare('UPDATE points SET aircraft_tail = ? WHERE tracker_id = ? AND aircraft_tail IS NULL')
        .bind(tracker.assigned_aircraft, id),
    );
  }
  if (body.pilot && tracker.assigned_pilot != null) {
    stmts.push(
      c.var.db.prepare('UPDATE flights SET pilot_id = ?, modified_at = unixepoch() WHERE tracker_id = ? AND pilot_id IS NULL RETURNING id')
        .bind(tracker.assigned_pilot, id),
      c.var.db.prepare('UPDATE points SET pilot_id = ? WHERE tracker_id = ? AND pilot_id IS NULL')
        .bind(tracker.assigned_pilot, id),
    );
  }
  if (stmts.length === 0) return c.json({ error: 'Nothing to apply' }, 400);
  // Recorded: each flight given an aircraft or pilot gets an edit_history row (migration 0002).
  const results = await recordedBatch(c, stmts);
  // Flight UPDATEs are at even indices (each is followed by its points UPDATE). Count their
  // ids: meta.changes includes the trigger's edit_history rows, and a flight missing both
  // fields is returned by both.
  const ids = results.filter((_, i) => i % 2 === 0).flatMap((r) => r.results as { id: number }[]);
  return c.json({ ok: true, flights: new Set(ids.map((r) => r.id)).size });
});

// ── Tile overlay endpoints ─────────────────────────────────────────────────────
//
// Tenant-scoped extra tile layers shown in the map legend (see
// shared/map-controls.ts for the client-side rendering/toggling). Read is open to
// any authenticated user (same as /api/trackers); only admins can configure them.
// Requires a tile URL template with lowercase {z}/{x}/{y} tokens (or their
// uppercase equivalents, which core's tileUrls() normalizes to lowercase).

// Backs the "Look up details" button in the add-layer and overlay forms (see
// src/tile-metadata.ts). Admin-only, like Test feed: it fetches a user-supplied URL
// server-side. A source with no published metadata is a normal, empty result.
app.get('/api/tile-metadata', requireAdmin, async (c) => {
  const url = c.req.query('url')?.trim();
  if (!url) return c.json({ error: 'url is required' }, 400);
  try {
    return c.json({ metadata: await lookupTileMetadata(url) });
  } catch (err) {
    return c.json({ error: String(err instanceof Error ? err.message : err) }, 400);
  }
});

app.get('/api/overlays', async (c) => {
  return c.json({ overlays: await queryTileOverlays(c.var.db) });
});

// default_enabled_by_basemap overrides default_enabled per basemap preset id (e.g.
// {"topo": true, "satellite": false}); null is no overrides (OverlayRequest checks it's a
// map of booleans).
app.post('/api/overlays', requireAdmin, valid('json', OverlayRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.label) return c.json({ error: 'label is required' }, 400);
  if (!validTileTemplate(body.url)) return c.json({ error: 'url must include {z}, {x}, and {y} placeholders' }, 400);

  const result = await c.var.db.prepare(
    'INSERT INTO tile_overlays (label, url, attribution, max_zoom, default_enabled, default_enabled_by_basemap) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(
    body.label, body.url, body.attribution || null, body.max_zoom ?? null, body.default_enabled ? 1 : 0,
    body.default_enabled_by_basemap ? JSON.stringify(body.default_enabled_by_basemap) : null,
  ).run();

  return c.json({ ok: true, id: result.meta.last_row_id as number });
});

app.put('/api/overlays/:id', requireAdmin, valid('json', OverlayRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid overlay id' }, 400);

  const existing = await c.var.db.prepare('SELECT id FROM tile_overlays WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Overlay not found' }, 404);

  const body = c.req.valid('json');
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];

  if (body.label !== undefined) {
    if (!body.label) return c.json({ error: 'label cannot be empty' }, 400);
    sets.push('label = ?'); vals.push(body.label);
  }
  if (body.url !== undefined) {
    if (!validTileTemplate(body.url)) return c.json({ error: 'url must include {z}, {x}, and {y} placeholders' }, 400);
    sets.push('url = ?'); vals.push(body.url);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'attribution')) { sets.push('attribution = ?'); vals.push(body.attribution || null); }
  if (Object.prototype.hasOwnProperty.call(body, 'max_zoom')) { sets.push('max_zoom = ?'); vals.push(body.max_zoom ?? null); }
  if (body.default_enabled !== undefined) { sets.push('default_enabled = ?'); vals.push(body.default_enabled ? 1 : 0); }
  if (Object.prototype.hasOwnProperty.call(body, 'default_enabled_by_basemap')) {
    sets.push('default_enabled_by_basemap = ?');
    vals.push(body.default_enabled_by_basemap ? JSON.stringify(body.default_enabled_by_basemap) : null);
  }

  if (sets.length === 0) return c.json({ error: 'Nothing to update' }, 400);

  vals.push(id);
  await c.var.db.prepare(`UPDATE tile_overlays SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  return c.json({ ok: true });
});

app.delete('/api/overlays/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid overlay id' }, 400);
  const result = await c.var.db.prepare('DELETE FROM tile_overlays WHERE id = ?').bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Overlay not found' }, 404);
  return c.json({ ok: true });
});

// ── Basemaps ─────────────────────────────────────────────────────────────────
//
// The map's base layers, tenant-wide (docs/tenant-basemaps-plan.md). `key` is made from the
// label and never changes: overlays' per-basemap defaults, devices' choices and color
// corrections refer to it.

/** How many raster basemaps clientBasemaps() offers. */
async function shownRasterBasemaps(db: D1Database, excludingId?: number): Promise<number> {
  const { results } = await db.prepare(
    "SELECT url FROM basemaps WHERE kind = 'raster' AND shown = 1 AND id != ?"
  ).bind(excludingId ?? -1).all<{ url: string }>();
  return results.filter(r => validTileTemplate(r.url)).length;
}

const LAST_BASEMAP_REFUSAL = 'The map needs at least one shown raster basemap';

function validBasemapUrl(kind: 'raster' | 'vector', url: unknown): string | null {
  if (kind === 'vector') return validPmtilesUrl(url) ? null : 'url must be an https URL of a .pmtiles archive';
  return validTileTemplate(url) ? null : 'url must include {z}, {x}, and {y} placeholders';
}

app.get('/api/basemaps', async (c) => {
  return c.json({ basemaps: await queryBasemaps(c.var.db) });
});

app.post('/api/basemaps', requireAdmin, valid('json', BasemapRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.label) return c.json({ error: 'label is required' }, 400);
  const kind = body.kind ?? 'raster';
  const urlError = validBasemapUrl(kind, body.url);
  if (urlError) return c.json({ error: urlError }, 400);

  const { results } = await c.var.db.prepare('SELECT key FROM basemaps').all<{ key: string }>();
  const taken = new Set(results.map(r => r.key));
  const base = basemapKeyFromLabel(body.label);
  let key = base;
  for (let n = 2; taken.has(key); n++) key = base + n;

  try {
    const result = await c.var.db.prepare(
      `INSERT INTO basemaps (key, label, kind, url, attribution, max_zoom, shown, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM basemaps))`
    ).bind(key, body.label, kind, body.url!, body.attribution || null, body.max_zoom ?? null, body.shown === false ? 0 : 1).run();
    return c.json({ ok: true, id: result.meta.last_row_id as number, key });
  } catch (err) {
    // Another create took the same key between the read above and this insert.
    if (String(err).includes('UNIQUE')) return c.json({ error: 'A basemap with that name was just added; try again.' }, 409);
    throw err;
  }
});

// Before /:id so "order" isn't read as an id.
app.put('/api/basemaps/order', requireAdmin, valid('json', BasemapOrderRequest), async (c) => {
  const { ids } = c.req.valid('json');
  // Every basemap, once each: a list from a stale page would leave orders that collide.
  const { results } = await c.var.db.prepare('SELECT id FROM basemaps').all<{ id: number }>();
  const all = new Set(results.map(r => r.id));
  if (ids.length !== all.size || new Set(ids).size !== ids.length || !ids.every(id => all.has(id))) {
    return c.json({ error: 'The basemaps have changed since this page loaded them.' }, 409);
  }
  await c.var.db.batch(ids.map((id, i) => c.var.db.prepare('UPDATE basemaps SET sort_order = ? WHERE id = ?').bind(i, id)));
  return c.json({ ok: true });
});

app.put('/api/basemaps/:id', requireAdmin, valid('json', BasemapRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid basemap id' }, 400);

  const existing = await c.var.db.prepare('SELECT kind, shown FROM basemaps WHERE id = ?')
    .bind(id).first<{ kind: 'raster' | 'vector'; shown: number }>();
  if (!existing) return c.json({ error: 'Basemap not found' }, 404);

  const body = c.req.valid('json');
  const kind = body.kind ?? existing.kind;
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];

  if (body.label !== undefined) {
    if (!body.label) return c.json({ error: 'label cannot be empty' }, 400);
    sets.push('label = ?'); vals.push(body.label);
  }
  if (body.url !== undefined || body.kind !== undefined) {
    if (body.url !== undefined) {
      const urlError = validBasemapUrl(kind, body.url);
      if (urlError) return c.json({ error: urlError }, 400);
      sets.push('url = ?'); vals.push(body.url);
    } else {
      // A kind change alone: the stored url has to suit the new kind.
      const { url } = (await c.var.db.prepare('SELECT url FROM basemaps WHERE id = ?').bind(id).first<{ url: string }>())!;
      const urlError = validBasemapUrl(kind, url);
      if (urlError) return c.json({ error: urlError }, 400);
    }
    sets.push('kind = ?'); vals.push(kind);
  }
  if (Object.prototype.hasOwnProperty.call(body, 'attribution')) { sets.push('attribution = ?'); vals.push(body.attribution || null); }
  if (Object.prototype.hasOwnProperty.call(body, 'max_zoom')) { sets.push('max_zoom = ?'); vals.push(body.max_zoom ?? null); }
  const shown = body.shown !== undefined ? body.shown : !!existing.shown;
  if (body.shown !== undefined) { sets.push('shown = ?'); vals.push(body.shown ? 1 : 0); }

  if (sets.length === 0) return c.json({ error: 'Nothing to update' }, 400);

  // Hiding the last shown raster basemap (or changing it to vector) would leave the web's map with none.
  const wasShownRaster = existing.kind === 'raster' && !!existing.shown;
  const staysShownRaster = kind === 'raster' && shown;
  if (wasShownRaster && !staysShownRaster && await shownRasterBasemaps(c.var.db, id) === 0) {
    return c.json({ error: LAST_BASEMAP_REFUSAL }, 409);
  }

  vals.push(id);
  await c.var.db.prepare(`UPDATE basemaps SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  return c.json({ ok: true });
});

app.delete('/api/basemaps/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid basemap id' }, 400);
  const existing = await c.var.db.prepare('SELECT kind, shown FROM basemaps WHERE id = ?')
    .bind(id).first<{ kind: string; shown: number }>();
  if (!existing) return c.json({ error: 'Basemap not found' }, 404);
  if (existing.kind === 'raster' && existing.shown && await shownRasterBasemaps(c.var.db, id) === 0) {
    return c.json({ error: LAST_BASEMAP_REFUSAL }, 409);
  }
  await c.var.db.prepare('DELETE FROM basemaps WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

// ── Edit history ──────────────────────────────────────────────────────────────

// Runs a route's writes as one batch with the signed-in user recorded for the
// edit_history triggers on flight_corrections and duty_days, on
// flights' aircraft/pilot and on the dated default duties and duty method (migration 0002):
// edit_actor is set first and cleared last, and a D1 batch
// is one transaction, so each change and its history rows land together or not at all.
// Every route that writes those goes through it. Returns the results of stmts.
//
// With base (a full-state save's base_history_id and the records it replaces), the batch
// is refused with a 409 when any of them changed after base.id (see "Edit conflicts"
// below). The check is a statement in the same batch, so no write can slip in between it
// and the save.
async function recordedBatch(c: AppContext, stmts: D1PreparedStatement[],
  base?: SaveBase): Promise<D1Result[]> {
  const db = c.var.db;
  // Inserting a second edit_actor row fails on its primary key, which aborts the batch
  // (a D1 batch is one transaction): the only way to raise an error from plain SQL
  // outside a trigger.
  const guard = base ? [db.prepare(
    `INSERT INTO edit_actor (id, user_id, user_name) SELECT 1, 0, '' WHERE EXISTS (SELECT 1 ${STALE_HISTORY_SQL})`
  ).bind(base.id, JSON.stringify(base.refs))] : [];
  let results: D1Result[];
  try {
    results = await db.batch([
      db.prepare('INSERT OR REPLACE INTO edit_actor (id, user_id, user_name) VALUES (1, ?, ?)').bind(c.var.user.id, c.var.user.name),
      ...guard,
      ...stmts,
      db.prepare('DELETE FROM edit_actor'),
    ]);
  } catch (e) {
    // Whatever failed, a change since base is the error worth reporting.
    const conflict = base && await staleSince(db, base.refs, base.id);
    if (conflict) {
      throw new HTTPException(409, { res: c.json({ error: `Changed by ${conflict.user_name ?? 'another user'} since you opened it. Reload and try again.`, conflict }, 409) });
    }
    throw e;
  }
  return results.slice(1 + guard.length, -1);
}

// ── Edit conflicts ────────────────────────────────────────────────────────────
// The flight form and the duty log's day form save a record's full state, so two admins
// editing the same flight or day would silently overwrite each other. Such a save sends
// base_history_id: the edit_history id the form's values are as of (the last_history_id
// of the GET its data came from: the flight store's corrections, the duty log's days).
// The default-duty and duty-method forms do the same for their whole lists.
// A history row for the record after it means someone changed it since, and the save is
// refused with 409 { error, conflict: { id, at, user_id, user_name } }, the newest such
// change. Without base_history_id the save isn't checked.
//
// Any record with history can use it: pass recordedBatch() its refs and the client's id.

// A record's history: [entity, entity_key] (keys as in migration 0002).
type HistoryRef = [entity: string, key: string];
// A full-state save's base_history_id and the records it replaces.
type SaveBase = { id: number; refs: HistoryRef[] };
type EditConflict = { id: number; at: number; user_id: number | null; user_name: string | null };

// The history rows for refs (?2, as JSON) after id ?1, for staleSince() and
// recordedBatch()'s guard. Any number of refs (a Through range's days) in one statement.
const STALE_HISTORY_SQL =
  `FROM edit_history WHERE id > ?1 AND (entity, entity_key) IN
     (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?2))`;

// The newest change to refs after history id baseId, or null when there's none.
async function staleSince(db: D1Database, refs: HistoryRef[], baseId: number): Promise<EditConflict | null> {
  return db.prepare(`SELECT id, at, user_id, user_name ${STALE_HISTORY_SQL} ORDER BY id DESC LIMIT 1`)
    .bind(baseId, JSON.stringify(refs)).first<EditConflict>();
}

// A request's base_history_id: undefined when it has none (no check), the id, or an
// error message.
function parseBaseHistoryId(v: unknown): number | undefined | string {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return Number.isSafeInteger(n) && (n as number) >= 0 ? n as number : 'base_history_id must be a non-negative integer';
}

// The newest edit_history id, any entity: what a snapshot of records with history (GET
// /api/flight-corrections, GET /api/duty-days, GET /api/duty-methods) is as of, read in the same batch as it.
// Every change up to it is in the snapshot, so it's both the corrections sync's cursor
// and the base_history_id of a form filled from the snapshot.
const LAST_HISTORY_ID_SQL = 'SELECT COALESCE(MAX(id), 0) AS last_history_id FROM edit_history';

function lastHistoryIdOf(result: D1Result): number {
  return (result.results[0] as { last_history_id: number } | undefined)?.last_history_id ?? 0;
}

const EDIT_HISTORY_ENTITIES = new Set(['flight_corrections', 'duty_days', 'flight_assignment',
  'pilot_default_duty', 'duty_method']);

// One record's history, newest first:
// ?entity=flight_corrections|duty_days|flight_assignment|pilot_default_duty|duty_method
// &key=<entity_key> (see migration 0002) and optionally &limit=<n> (default and maximum 100). entity can list
// several, comma-separated, for entities sharing a key (a tracked flight's corrections and
// its aircraft/pilot): their rows come interleaved, newest first.
app.get('/api/edit-history', requireAdmin, async (c) => {
  const entities = [...new Set((c.req.query('entity') ?? '').split(','))];
  const key = c.req.query('key') ?? '';
  if (!entities.every(e => EDIT_HISTORY_ENTITIES.has(e)) || !key) return c.json({ error: 'entity and key required' }, 400);
  const limit = Math.min(Math.max(parseInt(c.req.query('limit') ?? '100', 10) || 100, 1), 100);
  const { results } = await c.var.db.prepare(
    `SELECT * FROM edit_history WHERE entity IN (${entities.map(() => '?').join(', ')}) AND entity_key = ?
     ORDER BY id DESC LIMIT ?`
  ).bind(...entities, key, limit).all();
  c.header('Cache-Control', 'no-store');
  return c.json({ history: results });
});

// ── Bulk flight assignment route ──────────────────────────────────────────────

// The writes that set aircraft and/or pilot (undefined = unchanged) on tracked flights
// (ids: flights and their points, optionally limited to trackerId) and manual flights
// (entryIds: flight_corrections rows with no tracker). Shared by the assignment route and
// the flight form's save (POST /api/flight-corrections with assign), which batches them
// with the correction so the two land together.
function assignmentStatements(db: D1Database, { ids, entryIds, trackerId = null, aircraft_tail, pilot_id }: {
  ids: number[]; entryIds: number[]; trackerId?: number | null;
  aircraft_tail: string | null | undefined; pilot_id: number | null | undefined;
}): D1PreparedStatement[] {
  const flightSets = ['modified_at = unixepoch()'];
  const flightValsBase: (string | number | null)[] = [];
  const pointSets: string[] = [];
  const pointValsBase: (string | number | null)[] = [];

  if (aircraft_tail !== undefined) {
    flightSets.push('aircraft_tail = ?'); flightValsBase.push(aircraft_tail);
    pointSets.push('aircraft_tail = ?'); pointValsBase.push(aircraft_tail);
  }
  if (pilot_id !== undefined) {
    flightSets.push('pilot_id = ?'); flightValsBase.push(pilot_id);
    pointSets.push('pilot_id = ?'); pointValsBase.push(pilot_id);
  }

  // D1 limits to 100 bound parameters per statement; subtract the SET vars
  // (and tracker_id if present) to stay under the limit.
  const paramOverhead = Math.max(
    flightValsBase.length + (trackerId !== null ? 1 : 0),
    pointValsBase.length
  );
  const CHUNK = 100 - paramOverhead;
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const ph = chunk.map(() => '?').join(', ');

    const flightVals = [...flightValsBase, ...chunk];
    stmts.push(
      trackerId !== null
        ? db.prepare(`UPDATE flights SET ${flightSets.join(', ')} WHERE id IN (${ph}) AND tracker_id = ?`).bind(...flightVals, trackerId)
        : db.prepare(`UPDATE flights SET ${flightSets.join(', ')} WHERE id IN (${ph})`).bind(...flightVals)
    );

    if (pointSets.length > 0) {
      const pointVals = [...pointValsBase, ...chunk];
      stmts.push(
        db.prepare(
          `UPDATE points SET ${pointSets.join(', ')} WHERE id IN (SELECT point_id FROM point_flights WHERE flight_id IN (${ph}))`
        ).bind(...pointVals)
      );
    }
  }
  if (pointSets.length > 0) {
    const entrySets = [...pointSets, 'updated_at = unixepoch()'];
    const ENTRY_CHUNK = 100 - pointValsBase.length;
    for (let i = 0; i < entryIds.length; i += ENTRY_CHUNK) {
      const chunk = entryIds.slice(i, i + ENTRY_CHUNK);
      stmts.push(db.prepare(
        `UPDATE flight_corrections SET ${entrySets.join(', ')} WHERE tracker_id IS NULL AND id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(...pointValsBase, ...chunk));
    }
  }
  return stmts;
}

// Sets aircraft and/or pilot on tracked flights (flight_ids, written to flights and their
// points) and manual flights (entry_ids, flight_corrections rows with no tracker).
app.put('/api/flights/assignment', requireAdmin, valid('json', AssignmentRequest), async (c) => {
  const body = c.req.valid('json');

  const ids = body.flight_ids ?? [];
  const entryIds = body.entry_ids ?? [];
  if (ids.length === 0 && entryIds.length === 0) return c.json({ error: 'No valid flight IDs' }, 400);

  const hasAircraft = Object.prototype.hasOwnProperty.call(body, 'aircraft_tail');
  const hasPilot = Object.prototype.hasOwnProperty.call(body, 'pilot_id');
  if (!hasAircraft && !hasPilot) return c.json({ error: 'aircraft_tail or pilot_id required' }, 400);

  const trackerParam = c.req.query('tracker');
  const trackerId = trackerParam ? parseInt(trackerParam, 10) : null;
  if (trackerParam !== undefined && (trackerId === null || Number.isNaN(trackerId))) {
    return c.json({ error: 'tracker must be an integer' }, 400);
  }

  const aircraft_tail = hasAircraft ? (body.aircraft_tail ?? null) : undefined;
  const pilot_id = hasPilot ? (body.pilot_id ?? null) : undefined;
  // A manual flight always has a pilot (flight_corrections CHECK).
  if (entryIds.length > 0 && hasPilot && pilot_id === null) {
    return c.json({ error: 'Manual flights need a pilot' }, 400);
  }

  const stmts = assignmentStatements(c.var.db, { ids, entryIds, trackerId, aircraft_tail, pilot_id });
  await recordedBatch(c, stmts);

  let pilot_name: string | null = null;
  if (pilot_id != null) {
    const pilot = await c.var.db.prepare('SELECT name FROM pilots WHERE id = ?')
      .bind(pilot_id).first<{ name: string }>();
    pilot_name = pilot?.name ?? null;
  }

  const responseBody: Record<string, unknown> = { ok: true };
  if (aircraft_tail !== undefined) responseBody.aircraft_tail = aircraft_tail;
  if (pilot_id !== undefined) { responseBody.pilot_id = pilot_id; responseBody.pilot_name = pilot_name; }
  return c.json(responseBody);
});

// ── Flight corrections and pilot duty log routes ──────────────────────────────
// Corrections and manual flights (flight_corrections), applied by the client's flight
// store to every page's flights, and duty/rest days (duty_days), read by the duty log.
// See docs/duty-log-editing-plan.md and docs/flight-editor-plan.md.

type EntryFields = Pick<FlightCorrection,
  'start_time' | 'end_time' | 'origin_label' | 'destination_label' | 'remark' |
  'start_lat' | 'start_lon' | 'end_lat' | 'end_lon' | 'part91' | 'unpaid' | 'excluded' | 'pilot_id' | 'aircraft_tail'>;

const ENTRY_COLUMNS = [
  'start_time', 'end_time', 'origin_label', 'destination_label', 'remark',
  'start_lat', 'start_lon', 'end_lat', 'end_lon', 'part91', 'unpaid', 'excluded', 'pilot_id', 'aircraft_tail',
] as const;

// The columns that make a tracked-flight row change something: a value that isn't NULL, or
// a flag that's set (unpaid needs part91, and pilot, aircraft and coordinates are refused
// for tracked flights). A row with none of them is deleted rather than kept, so "has a row"
// stays the same as "has corrections". EMPTY_TRACKED_ENTRY_SQL (the bulk route's cleanup)
// and isEmptyTrackedEntry() (the form's save) are both built from these lists, so they agree.
const TRACKED_ENTRY_VALUE_COLUMNS = ['start_time', 'end_time', 'origin_label', 'destination_label', 'remark'] as const;
const TRACKED_ENTRY_FLAG_COLUMNS = ['part91', 'excluded'] as const;

const EMPTY_TRACKED_ENTRY_SQL = ['tracker_id IS NOT NULL',
  ...TRACKED_ENTRY_VALUE_COLUMNS.map(k => `${k} IS NULL`), ...TRACKED_ENTRY_FLAG_COLUMNS.map(k => `${k} = 0`)].join(' AND ');

function isEmptyTrackedEntry(f: EntryFields): boolean {
  return TRACKED_ENTRY_VALUE_COLUMNS.every(k => f[k] == null) && TRACKED_ENTRY_FLAG_COLUMNS.every(k => !f[k]);
}

async function pilotExists(db: D1Database, pilotId: number): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM pilots WHERE id = ?').bind(pilotId).first();
}

async function aircraftExists(db: D1Database, tail: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM aircraft WHERE tail_number = ?').bind(tail).first();
}

// The tracker's flight a tracked correction is keyed to (tracker_id, flight_start_time).
type TrackerFlight = { id: number; end_time: number | null };

// "HH:MM" → itself, null/'' → null, anything else → undefined (invalid).
function hhmm(v: unknown): string | null | undefined {
  if (v == null || v === '') return null;
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined;
}

// Validates a flight_corrections body (the form's full state) for a tracked-flight
// correction or a manual flight. Returns the column values or an error message. A tracked
// correction passes the tracker's flight it's keyed to (null if there's none), whose end
// stands in for an uncorrected arrival.
async function parseEntryFields(db: D1Database, body: Record<string, unknown>,
  tracked: false | { flight: TrackerFlight | null }): Promise<EntryFields | string> {
  const int = (k: string): number | null | string => {
    const v = body[k];
    if (v == null) return null;
    return typeof v === 'number' && Number.isInteger(v) ? v : `${k} must be an integer or null`;
  };
  const num = (k: string, max: number): number | null | string => {
    const v = body[k];
    if (v == null) return null;
    return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : `${k} must be a coordinate or null`;
  };
  const text = (k: string): string | null | { error: string } => {
    const v = body[k];
    if (v == null) return null;
    if (typeof v !== 'string') return { error: `${k} must be a string or null` };
    const t = v.trim();
    if (t.length > MAX_FLIGHT_TEXT_LENGTH) return { error: `${k} must be at most ${MAX_FLIGHT_TEXT_LENGTH} characters` };
    return t || null;
  };
  const start_time = int('start_time');
  const end_time = int('end_time');
  const pilot_id = int('pilot_id');
  const start_lat = num('start_lat', 90), start_lon = num('start_lon', 180);
  const end_lat = num('end_lat', 90), end_lon = num('end_lon', 180);
  for (const v of [start_time, end_time, pilot_id, start_lat, start_lon, end_lat, end_lon]) if (typeof v === 'string') return v;
  const origin_label = text('origin_label');
  const destination_label = text('destination_label');
  const remark = text('remark');
  const aircraft_tail = text('aircraft_tail');
  for (const v of [origin_label, destination_label, remark, aircraft_tail]) if (v && typeof v === 'object') return v.error;

  const fields: EntryFields = {
    start_time: start_time as number | null,
    end_time: end_time as number | null,
    origin_label: origin_label as string | null,
    destination_label: destination_label as string | null,
    remark: remark as string | null,
    start_lat: start_lat as number | null,
    start_lon: start_lon as number | null,
    end_lat: end_lat as number | null,
    end_lon: end_lon as number | null,
    part91: body.part91 ? 1 : 0,
    unpaid: body.unpaid ? 1 : 0,
    excluded: body.excluded ? 1 : 0,
    pilot_id: pilot_id as number | null,
    aircraft_tail: aircraft_tail as string | null,
  };
  // A tracked flight's uncorrected time is its tracker's. A manual flight needs an arrival
  // after its departure; a tracked one can land in the minute it took off (a flight under a
  // minute, which the flight form saves with Dep = Arr), so only an earlier arrival is refused.
  let start = fields.start_time, end = fields.end_time;
  const filledIn = tracked && (start == null) !== (end == null);
  if (filledIn) {
    start ??= body.flight_start_time as number;
    end ??= tracked.flight?.end_time ?? null;
  }
  if (start != null && end != null && (tracked ? end < start : end <= start)) {
    return filledIn
      ? `The arrival would be before the departure: check the corrected time against the tracker's other time`
      : 'end_time must be after start_time';
  }
  // A flight over a day is a mistyped time (the flight form reads an arrival before the
  // departure as the next day).
  if (start != null && end != null && end - start > MAX_FLIGHT_SECS) {
    return `A flight can't be longer than ${MAX_FLIGHT_SECS / 3600} hours: check the departure and arrival times (an arrival before the departure is the next day)`;
  }
  // Part 135 is flying for compensation, so only Part 91 can be unpaid.
  if (fields.unpaid && !fields.part91) return 'Only a Part 91 flight can be unpaid';
  if ((fields.start_lat == null) !== (fields.start_lon == null) || (fields.end_lat == null) !== (fields.end_lon == null)) {
    return 'Set both latitude and longitude of an endpoint, or neither';
  }
  if (tracked) {
    // A tracked flight's pilot and aircraft live on the flight (PUT /api/flights/assignment).
    if (fields.pilot_id != null || fields.aircraft_tail != null) {
      return 'pilot_id and aircraft_tail are set through /api/flights/assignment for tracked flights';
    }
    // Its coordinates come from its points.
    if (fields.start_lat != null || fields.end_lat != null) return 'Tracked flights take coordinates from their points';
  } else {
    if (fields.pilot_id == null) return 'pilot_id is required';
    if (fields.start_time == null || fields.end_time == null) return 'start_time and end_time are required';
  }
  if (fields.pilot_id != null && !await pilotExists(db, fields.pilot_id)) return 'Pilot not found';
  if (fields.aircraft_tail != null && !await aircraftExists(db, fields.aircraft_tail)) return 'Aircraft not found';
  return fields;
}

// A tracked-flight save's optional assignment: { aircraft_tail?, pilot_id? } (a key left
// out = unchanged), written to the tracker's flight the correction is keyed to. Returns
// null when there's nothing to assign, the validated change, or an error message.
async function parseTrackedAssign(db: D1Database, v: unknown, flight: TrackerFlight | null): Promise<
  { flight_id: number; set: { aircraft_tail: string | null | undefined; pilot_id: number | null | undefined } } | null | string> {
  if (v == null) return null;
  if (typeof v !== 'object') return 'assign must be an object';
  const a = v as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(a, k);
  if (!has('aircraft_tail') && !has('pilot_id')) return null;
  const aircraft_tail = has('aircraft_tail') ? a.aircraft_tail ?? null : undefined;
  const pilot_id = has('pilot_id') ? a.pilot_id ?? null : undefined;
  if (aircraft_tail != null && typeof aircraft_tail !== 'string') return 'assign.aircraft_tail must be a string or null';
  if (pilot_id != null && !Number.isInteger(pilot_id)) return 'assign.pilot_id must be an integer or null';
  if (!flight) return 'The tracker has no flight starting at flight_start_time to assign (reload and try again)';
  if (pilot_id != null && !await pilotExists(db, pilot_id as number)) return 'Pilot not found';
  if (aircraft_tail != null && !await aircraftExists(db, aircraft_tail)) return 'Aircraft not found';
  return { flight_id: flight.id, set: { aircraft_tail: aircraft_tail as string | null | undefined, pilot_id: pilot_id as number | null | undefined } };
}

// The rows written since the client's cursor, for the flight store to merge into its copy
// and apply to its flights (the same shape as GET /api/flights/complete?since=). The cursor
// is an edit_history id: the history triggers (migration 0002) record every insert, update
// and delete, keyed '<tracker_id>/<flight_start_time>' or 'manual/<id>', so the keys changed
// after it are the rows to send, and a key with no row now was deleted. ?since=<id> returns
// { entries, deleted: [keys], last_history_id } (LAST_HISTORY_ID_SQL: the newest id of any
// entity, so it's also the flight form's base_history_id). Without it (or 0), or with one
// past the newest id (a reset or recreated database), it returns every row and full: true,
// and the client replaces its copy. Readable by anyone signed in, like the flights it's
// applied to; only writes are admin-only.

// Each key changed after ?1, with its row now (NULL columns for a deleted one), looked up by
// primary key or the (tracker_id, flight_start_time) unique index.
const ENTRIES_SINCE_SQL =
  `WITH changed AS (
     SELECT DISTINCT entity_key AS key FROM edit_history WHERE entity = 'flight_corrections' AND id > ?1
   )
   SELECT changed.key, fc.* FROM changed
   LEFT JOIN flight_corrections fc ON fc.id = CASE
     WHEN substr(changed.key, 1, 7) = 'manual/' THEN CAST(substr(changed.key, 8) AS INTEGER)
     ELSE (SELECT id FROM flight_corrections
           WHERE tracker_id = CAST(substr(changed.key, 1, instr(changed.key, '/') - 1) AS INTEGER)
             AND flight_start_time = CAST(substr(changed.key, instr(changed.key, '/') + 1) AS INTEGER))
   END`;

app.get('/api/flight-corrections', async (c) => {
  c.header('Cache-Control', 'no-store');
  const since = parseInt(c.req.query('since') ?? '0', 10) || 0;
  // The cursor and the rows in one batch (a transaction), so they match even if a write
  // comes in between; the next request picks that up.
  const read = async (rows: D1PreparedStatement) => {
    const [cursor, result] = await c.var.db.batch([c.var.db.prepare(LAST_HISTORY_ID_SQL), rows]);
    return { lastHistoryId: lastHistoryIdOf(cursor), rows: result.results };
  };
  if (since > 0) {
    const { lastHistoryId, rows } = await read(c.var.db.prepare(ENTRIES_SINCE_SQL).bind(since));
    if (since <= lastHistoryId) {
      const entries: FlightCorrection[] = [];
      const deleted: string[] = [];
      for (const { key, ...row } of rows as ({ key: string } & FlightCorrection)[]) {
        if (row.id == null) deleted.push(key);
        else entries.push(row);
      }
      return c.json({ entries, deleted, last_history_id: lastHistoryId });
    }
  }
  const { lastHistoryId, rows } = await read(c.var.db.prepare('SELECT * FROM flight_corrections ORDER BY id'));
  return c.json({ entries: rows as FlightCorrection[], deleted: [], last_history_id: lastHistoryId, full: true });
});

// One pilot's duty log: { days, default_duties, duty_methods, last_history_id }, read in
// one batch: their duty/rest days, their dated default duties and the operator's dated
// §135.267 method (both oldest first; migration 0002), everything the log computes from
// besides flights (which, with corrections, come from the flight store). last_history_id
// is the day form's and the default-duty form's base_history_id.
app.get('/api/duty-days', async (c) => {
  const pilotId = parseInt(c.req.query('pilot') ?? '', 10);
  if (Number.isNaN(pilotId)) return c.json({ error: 'pilot must be an integer' }, 400);
  const [cursor, days, defaults, methods] = await c.var.db.batch([
    c.var.db.prepare(LAST_HISTORY_ID_SQL),
    c.var.db.prepare('SELECT * FROM duty_days WHERE pilot_id = ? ORDER BY date').bind(pilotId),
    c.var.db.prepare(DEFAULT_DUTIES_SQL).bind(pilotId),
    c.var.db.prepare(DUTY_METHODS_SQL),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({
    days: days.results as DutyDay[],
    default_duties: defaults.results as DefaultDuty[],
    duty_methods: methods.results as DutyMethodEntry[],
    last_history_id: lastHistoryIdOf(cursor),
  });
});

app.post('/api/flight-corrections', requireAdmin, valid('json', CorrectionRequest), async (c) => {
  const body: Record<string, unknown> = c.req.valid('json');
  const tracked = body.tracker_id != null || body.flight_start_time != null;
  if (tracked && !(Number.isInteger(body.tracker_id) && Number.isInteger(body.flight_start_time))) {
    return c.json({ error: 'tracker_id and flight_start_time must both be integers' }, 400);
  }
  // The tracker's flight this corrects: its end for an uncorrected arrival, and where the
  // assignment goes.
  const flight = tracked
    ? await c.var.db.prepare('SELECT id, end_time FROM flights WHERE tracker_id = ? AND start_time = ?')
      .bind(body.tracker_id, body.flight_start_time).first<TrackerFlight>()
    : null;
  const fields = await parseEntryFields(c.var.db, body, tracked && { flight });
  if (typeof fields === 'string') return c.json({ error: fields }, 400);
  const vals = ENTRY_COLUMNS.map(k => fields[k]);
  const baseId = parseBaseHistoryId(body.base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);

  let entry: FlightCorrection | null;
  if (tracked) {
    if (!await c.var.db.prepare('SELECT 1 FROM trackers WHERE id = ?').bind(body.tracker_id).first()) {
      return c.json({ error: 'Tracker not found' }, 400);
    }
    // The flight form's aircraft/pilot change ({ aircraft_tail?, pilot_id? }) for the
    // corrected flight, written in the same batch as the correction so a save lands whole
    // or not at all.
    const assign = await parseTrackedAssign(c.var.db, body.assign, flight);
    if (typeof assign === 'string') return c.json({ error: assign }, 400);
    const assignStmts = assign ? assignmentStatements(c.var.db, { ids: [assign.flight_id], entryIds: [], ...assign.set }) : [];
    // The form showed the flight's corrections and its aircraft/pilot, so a change to
    // either since (the bulk actions and PUT /api/flights/assignment included) is a conflict.
    const key = `${body.tracker_id}/${body.flight_start_time}`;
    const base = baseId === undefined ? undefined
      : { id: baseId, refs: [['flight_corrections', key], ['flight_assignment', key]] as HistoryRef[] };
    if (isEmptyTrackedEntry(fields)) {
      await recordedBatch(c, [
        c.var.db.prepare('DELETE FROM flight_corrections WHERE tracker_id = ? AND flight_start_time = ?')
          .bind(body.tracker_id, body.flight_start_time),
        ...assignStmts,
      ], base);
      return c.json({ entry: null });
    }
    const [upsert] = await recordedBatch(c, [
      c.var.db.prepare(
        `INSERT INTO flight_corrections (tracker_id, flight_start_time, ${ENTRY_COLUMNS.join(', ')})
         VALUES (?, ?, ${ENTRY_COLUMNS.map(() => '?').join(', ')})
         ON CONFLICT (tracker_id, flight_start_time) DO UPDATE SET
           ${ENTRY_COLUMNS.map(k => `${k} = excluded.${k}`).join(', ')}, updated_at = unixepoch()
         RETURNING *`
      ).bind(body.tracker_id, body.flight_start_time, ...vals),
      ...assignStmts,
    ], base);
    entry = (upsert.results[0] as FlightCorrection | undefined) ?? null;
  } else {
    // A new manual flight: there's nothing to conflict with, so base_history_id is ignored.
    const [insert] = await recordedBatch(c, [c.var.db.prepare(
      `INSERT INTO flight_corrections (${ENTRY_COLUMNS.join(', ')})
       VALUES (${ENTRY_COLUMNS.map(() => '?').join(', ')}) RETURNING *`
    ).bind(...vals)]);
    entry = (insert.results[0] as FlightCorrection | undefined) ?? null;
  }
  return c.json({ entry });
});

// Updates a manual flight (the body is the form's full state, with base_history_id: see
// "Edit conflicts").
app.put('/api/flight-corrections/:id', requireAdmin, valid('json', CorrectionRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (Number.isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const existing = await c.var.db.prepare('SELECT tracker_id FROM flight_corrections WHERE id = ?')
    .bind(id).first<{ tracker_id: number | null }>();
  if (!existing) return c.json({ error: 'Not found' }, 404);
  // A tracked flight's correction is saved by POST (keyed by tracker and start time), which
  // also takes the flight's aircraft/pilot change and drops a row left empty.
  if (existing.tracker_id != null) {
    return c.json({ error: 'Tracked-flight corrections are saved with POST /api/flight-corrections' }, 400);
  }
  const body: Record<string, unknown> = c.req.valid('json');
  const fields = await parseEntryFields(c.var.db, body, false);
  if (typeof fields === 'string') return c.json({ error: fields }, 400);
  const baseId = parseBaseHistoryId(body.base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  const [update] = await recordedBatch(c, [c.var.db.prepare(
    `UPDATE flight_corrections SET ${ENTRY_COLUMNS.map(k => `${k} = ?`).join(', ')}, updated_at = unixepoch()
     WHERE id = ? RETURNING *`
  ).bind(...ENTRY_COLUMNS.map(k => fields[k]), id)],
  baseId === undefined ? undefined : { id: baseId, refs: [['flight_corrections', flightCorrectionKey({ tracker_id: null, id, flight_start_time: null })]] });
  return c.json({ entry: (update.results[0] as FlightCorrection | undefined) ?? null });
});

// Sets Part 91 and/or removed on many flights at once (the flight editor's bulk actions),
// in one batch. Tracked flights are upserted keeping their other corrections; manual
// flights are updated by id. Setting Part 135 clears unpaid (only Part 91 can be unpaid).
// Tracked rows left with nothing in them are deleted.
app.post('/api/flight-corrections/bulk', requireAdmin, valid('json', BulkFlagsRequest), async (c) => {
  const body = c.req.valid('json');
  if (body.flights.length === 0) return c.json({ error: 'flights must be a non-empty array' }, 400);
  if (body.flights.length > 5000) return c.json({ error: 'At most 5000 flights at a time' }, 400);
  const set = body.set ?? {};
  const flag = (v: unknown): number | null => v === undefined ? null : (v ? 1 : 0);
  const part91 = flag(set.part91), excluded = flag(set.excluded);
  if (part91 === null && excluded === null) return c.json({ error: 'set.part91 or set.excluded required' }, 400);

  const tracked: { tracker_id: number; flight_start_time: number }[] = [];
  const entryIds: number[] = [];
  for (const f of body.flights) {
    if ('entry_id' in f) entryIds.push(f.entry_id);
    else tracked.push({ tracker_id: f.tracker_id, flight_start_time: f.flight_start_time });
  }
  const trackerIds = [...new Set(tracked.map(f => f.tracker_id))];
  if (trackerIds.length) {
    const { results } = await c.var.db.prepare(
      `SELECT id FROM trackers WHERE id IN (${trackerIds.map(() => '?').join(', ')})`
    ).bind(...trackerIds).all<{ id: number }>();
    if (results.length !== trackerIds.length) return c.json({ error: 'Tracker not found' }, 400);
  }

  // One statement per kind of flight, whatever the selection's size (json_each over the
  // refs), so a large selection stays well inside D1's per-request query limit.
  const stmts: D1PreparedStatement[] = [];
  if (tracked.length) {
    // A flight with no row only needs one when this sets Part 91 or removed; otherwise
    // (Part 135, restore) only existing rows are updated, so a flight with no corrections
    // doesn't get a row inserted and then deleted as empty (two pointless history rows).
    stmts.push(part91 === 1 || excluded === 1
      ? c.var.db.prepare(
        `INSERT INTO flight_corrections (tracker_id, flight_start_time, part91, excluded)
         SELECT json_extract(value, '$.tracker_id'), json_extract(value, '$.flight_start_time'), COALESCE(?2, 0), COALESCE(?3, 0)
         FROM json_each(?1) WHERE true
         ON CONFLICT (tracker_id, flight_start_time) DO UPDATE SET
           part91 = COALESCE(?2, part91), unpaid = CASE WHEN COALESCE(?2, part91) = 0 THEN 0 ELSE unpaid END,
           excluded = COALESCE(?3, excluded), updated_at = unixepoch()`
      ).bind(JSON.stringify(tracked), part91, excluded)
      : c.var.db.prepare(
        `UPDATE flight_corrections SET part91 = COALESCE(?2, part91), unpaid = CASE WHEN COALESCE(?2, part91) = 0 THEN 0 ELSE unpaid END,
           excluded = COALESCE(?3, excluded), updated_at = unixepoch()
         WHERE (tracker_id, flight_start_time) IN
           (SELECT json_extract(value, '$.tracker_id'), json_extract(value, '$.flight_start_time') FROM json_each(?1))`
      ).bind(JSON.stringify(tracked), part91, excluded));
  }
  if (entryIds.length) {
    stmts.push(c.var.db.prepare(
      `UPDATE flight_corrections SET part91 = COALESCE(?2, part91), unpaid = CASE WHEN COALESCE(?2, part91) = 0 THEN 0 ELSE unpaid END,
         excluded = COALESCE(?3, excluded), updated_at = unixepoch()
       WHERE id IN (SELECT value FROM json_each(?1))`
    ).bind(JSON.stringify(entryIds), part91, excluded));
  }
  // Only this request's tracked rows: a cleanup over the whole table would record other
  // rows' deletions in the history as this user's.
  if (tracked.length) {
    stmts.push(c.var.db.prepare(
      `DELETE FROM flight_corrections WHERE ${EMPTY_TRACKED_ENTRY_SQL} AND (tracker_id, flight_start_time) IN
         (SELECT json_extract(value, '$.tracker_id'), json_extract(value, '$.flight_start_time') FROM json_each(?1))`
    ).bind(JSON.stringify(tracked)));
  }
  await recordedBatch(c, stmts);
  return c.json({ ok: true });
});

// The flight form's Revert to tracker and Delete send ?base_history_id= (see "Edit
// conflicts"), checked against the row's corrections only: a revert leaves the flight's
// aircraft/pilot as they are.
app.delete('/api/flight-corrections/:id', requireAdmin, valid('query', BaseHistoryQuery), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (Number.isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const baseId = parseBaseHistoryId(c.req.valid('query').base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  let base: SaveBase | undefined;
  if (baseId !== undefined) {
    const row = await c.var.db.prepare('SELECT id, tracker_id, flight_start_time FROM flight_corrections WHERE id = ?')
      .bind(id).first<Pick<FlightCorrection, 'id' | 'tracker_id' | 'flight_start_time'>>();
    if (!row) return c.json({ error: 'Not found' }, 404);
    base = { id: baseId, refs: [['flight_corrections', flightCorrectionKey(row)]] };
  }
  const [result] = await recordedBatch(c, [c.var.db.prepare('DELETE FROM flight_corrections WHERE id = ?').bind(id)], base);
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

type DutyDayFields = { dutyStart: string | null; dutyEnd: string | null; rest: number; note: string | null };

// Validates a duty-day body ({ duty_start, duty_end, rest, note }). Returns the fields or
// an error message.
function parseDutyDayFields(body: { duty_start?: unknown; duty_end?: unknown; rest?: unknown; note?: unknown }): DutyDayFields | string {
  const dutyStart = hhmm(body.duty_start);
  const dutyEnd = hhmm(body.duty_end);
  if (dutyStart === undefined || dutyEnd === undefined) return 'Duty times must be HH:MM';
  if ((dutyStart == null) !== (dutyEnd == null)) return 'Set both duty start and end, or neither';
  // An end before the start is past midnight, so an equal one would read as a 24-hour duty.
  if (dutyStart != null && dutyStart === dutyEnd) return 'The duty end must differ from its start';
  const rest = body.rest ? 1 : 0;
  if (rest && dutyStart != null) return 'A rest day has no duty times';
  if (body.note != null && typeof body.note !== 'string') return 'note must be a string';
  const note = typeof body.note === 'string' ? body.note.trim() || null : null;
  if (note != null && note.length > MAX_DUTY_NOTE_LENGTH) return `The note must be at most ${MAX_DUTY_NOTE_LENGTH} characters`;
  return { dutyStart, dutyEnd, rest, note };
}

// The write that sets one pilot's dates to fields: one statement whatever the number of
// dates (json_each over them), since D1 counts each statement in a batch against its
// per-request query limit. A day with nothing left to record is cleared rather than kept
// as an empty row. rest_designated_at records when rest was first marked (FAA
// interpretations require rest to be known in advance), so later edits to the note keep
// it; unmarking rest clears it.
function dutyDayStatement(db: D1Database, pilotId: number, dates: string[], f: DutyDayFields): D1PreparedStatement {
  if (!f.rest && f.dutyStart == null && f.note == null) {
    return db.prepare('DELETE FROM duty_days WHERE pilot_id = ? AND date IN (SELECT value FROM json_each(?))')
      .bind(pilotId, JSON.stringify(dates));
  }
  // WHERE true: SQLite needs it to parse an upsert's ON CONFLICT after a SELECT.
  return db.prepare(
    `INSERT INTO duty_days (pilot_id, date, duty_start, duty_end, rest, rest_designated_at, note)
     SELECT ?1, value, ?3, ?4, ?5, CASE WHEN ?5 = 1 THEN unixepoch() END, ?6 FROM json_each(?2) WHERE true
     ON CONFLICT (pilot_id, date) DO UPDATE SET
       duty_start = excluded.duty_start, duty_end = excluded.duty_end, rest = excluded.rest, note = excluded.note,
       rest_designated_at = CASE WHEN excluded.rest = 1 THEN COALESCE(duty_days.rest_designated_at, unixepoch()) END`
  ).bind(pilotId, JSON.stringify(dates), f.dutyStart, f.dutyEnd, f.rest, f.note);
}

// { dates: [YYYY-MM-DD, …] } of a range request, or an error message.
function parseDutyDates(v: unknown): string[] | string {
  if (!Array.isArray(v) || v.length === 0) return 'dates must be a non-empty array';
  if (v.length > MAX_DUTY_DAYS_PER_REQUEST) return `At most ${MAX_DUTY_DAYS_PER_REQUEST} days at a time`;
  for (const d of v) {
    if (typeof d !== 'string' || !isDateKey(d)) {
      return 'dates must be YYYY-MM-DD';
    }
  }
  return [...new Set(v as string[])];
}

// A day form save's base (see "Edit conflicts"): every date of the range, since the form
// (and its confirm, dutySaveConfirmText) showed them all from the same GET /api/duty-days.
function dutyDaysBase(pilotId: number, dates: string[], v: unknown): SaveBase | undefined | string {
  const id = parseBaseHistoryId(v);
  if (typeof id === 'string') return id;
  return id === undefined ? undefined : { id, refs: dates.map(d => ['duty_days', `${pilotId}/${d}`]) };
}

// Sets one pilot's dates ({ dates, duty_start, duty_end, rest, note, base_history_id }) in
// one statement: the day form, for one day or a Through range. All the days are written,
// or none.
app.put('/api/duty-days/:pilot', requireAdmin, valid('json', DutyDaysRequest), async (c) => {
  const pilotId = parseInt(c.req.param('pilot') ?? '', 10);
  if (Number.isNaN(pilotId)) return c.json({ error: 'Invalid pilot id' }, 400);
  const body = c.req.valid('json');
  const dates = parseDutyDates(body.dates);
  if (typeof dates === 'string') return c.json({ error: dates }, 400);
  const fields = parseDutyDayFields(body);
  if (typeof fields === 'string') return c.json({ error: fields }, 400);
  const base = dutyDaysBase(pilotId, dates, body.base_history_id);
  if (typeof base === 'string') return c.json({ error: base }, 400);
  if (!await pilotExists(c.var.db, pilotId)) return c.json({ error: 'Pilot not found' }, 404);
  await recordedBatch(c, [dutyDayStatement(c.var.db, pilotId, dates, fields)], base);
  return c.json({ ok: true });
});

// Clears many dates at once ({ dates, base_history_id }), in one statement.
app.post('/api/duty-days/:pilot/clear', requireAdmin, valid('json', DutyDaysClearRequest), async (c) => {
  const pilotId = parseInt(c.req.param('pilot') ?? '', 10);
  if (Number.isNaN(pilotId)) return c.json({ error: 'Invalid pilot id' }, 400);
  const body = c.req.valid('json');
  const dates = parseDutyDates(body.dates);
  if (typeof dates === 'string') return c.json({ error: dates }, 400);
  const base = dutyDaysBase(pilotId, dates, body.base_history_id);
  if (typeof base === 'string') return c.json({ error: base }, 400);
  await recordedBatch(c, [c.var.db.prepare('DELETE FROM duty_days WHERE pilot_id = ? AND date IN (SELECT value FROM json_each(?))')
    .bind(pilotId, JSON.stringify(dates))], base);
  return c.json({ ok: true });
});

// ── Dated default duty and duty method ────────────────────────────────────────
// Each is a list of entries by effective date (migration 0002): a day uses the entry with
// the latest date on or before it, or the earliest entry when they're all later. A change
// is a new entry from its date on, so past months keep the value they were checked with;
// editing or removing an entry (a typo fix) changes the days it covered, and the edit
// history records it. Each list's form shows and saves against all of it, so its base
// (see "Edit conflicts") is the whole list: '<pilot_id>' or 'tenant'.

const DEFAULT_DUTIES_SQL = 'SELECT effective_date, duty_start, duty_end FROM pilot_default_duty WHERE pilot_id = ? ORDER BY effective_date';
const DUTY_METHODS_SQL = 'SELECT effective_date, method FROM duty_method_history ORDER BY effective_date';

// A dated-entry save's effective_date and replaces (the date of the entry being edited,
// when the edit moves it; omitted for a new entry or one keeping its date), or an error.
function parseDatedEntry(body: { effective_date?: unknown; replaces?: unknown }): { date: string; replaces: string | null } | string {
  if (typeof body.effective_date !== 'string' || !isDateKey(body.effective_date)) return 'effective_date must be YYYY-MM-DD';
  if (body.replaces != null && (typeof body.replaces !== 'string' || !isDateKey(body.replaces))) return 'replaces must be YYYY-MM-DD';
  return { date: body.effective_date, replaces: body.replaces != null && body.replaces !== body.effective_date ? body.replaces : null };
}

function savedBase(id: number | undefined, ref: HistoryRef): SaveBase | undefined {
  return id === undefined ? undefined : { id, refs: [ref] };
}

// One pilot's default duty from a date: { effective_date, duty_start, duty_end,
// replaces?, base_history_id? }. Times are both HH:MM (not equal) or both null (no default
// from that date); an entry already on that date is replaced, and so is the one dated
// replaces (moved to effective_date), in the same batch. Returns { default_duties }.
app.put('/api/pilots/:id/default-duty', requireAdmin, valid('json', DefaultDutyRequest), async (c) => {
  const pilotId = parseInt(c.req.param('id'), 10);
  if (Number.isNaN(pilotId)) return c.json({ error: 'Invalid pilot id' }, 400);
  const body = c.req.valid('json');
  const entry = parseDatedEntry(body);
  if (typeof entry === 'string') return c.json({ error: entry }, 400);
  const start = hhmm(body.duty_start), end = hhmm(body.duty_end);
  if (start === undefined || end === undefined) return c.json({ error: 'Default duty times must be HH:MM' }, 400);
  if ((start == null) !== (end == null)) return c.json({ error: 'Set both default duty start and end, or neither' }, 400);
  if (start != null && start === end) return c.json({ error: 'The default duty end must differ from its start' }, 400);
  const baseId = parseBaseHistoryId(body.base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  if (!await pilotExists(c.var.db, pilotId)) return c.json({ error: 'Pilot not found' }, 404);
  const db = c.var.db;
  const results = await recordedBatch(c, [
    ...entry.replaces ? [db.prepare('DELETE FROM pilot_default_duty WHERE pilot_id = ? AND effective_date = ?').bind(pilotId, entry.replaces)] : [],
    db.prepare(
      `INSERT INTO pilot_default_duty (pilot_id, effective_date, duty_start, duty_end) VALUES (?, ?, ?, ?)
       ON CONFLICT (pilot_id, effective_date) DO UPDATE SET duty_start = excluded.duty_start, duty_end = excluded.duty_end`
    ).bind(pilotId, entry.date, start, end),
    db.prepare(DEFAULT_DUTIES_SQL).bind(pilotId),
  ], savedBase(baseId, ['pilot_default_duty', String(pilotId)]));
  return c.json({ default_duties: results[results.length - 1].results as DefaultDuty[] });
});

// Removes the entry dated :date (?base_history_id=): its days fall back to the entry before
// it (or, for the earliest, the next one). Returns { default_duties }.
app.delete('/api/pilots/:id/default-duty/:date', requireAdmin, valid('query', BaseHistoryQuery), async (c) => {
  const pilotId = parseInt(c.req.param('id'), 10);
  if (Number.isNaN(pilotId)) return c.json({ error: 'Invalid pilot id' }, 400);
  const date = c.req.param('date');
  if (!isDateKey(date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
  const baseId = parseBaseHistoryId(c.req.valid('query').base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  const db = c.var.db;
  const [del, list] = await recordedBatch(c, [
    db.prepare('DELETE FROM pilot_default_duty WHERE pilot_id = ? AND effective_date = ?').bind(pilotId, date),
    db.prepare(DEFAULT_DUTIES_SQL).bind(pilotId),
  ], savedBase(baseId, ['pilot_default_duty', String(pilotId)]));
  if (del.meta.changes === 0) return c.json({ error: 'No default duty on that date' }, 404);
  return c.json({ default_duties: list.results as DefaultDuty[] });
});

// The operator's §135.267 method by date: { methods, last_history_id } (the Global
// Settings form's base_history_id), read in one batch.
app.get('/api/duty-methods', async (c) => {
  const [cursor, methods] = await c.var.db.batch([c.var.db.prepare(LAST_HISTORY_ID_SQL), c.var.db.prepare(DUTY_METHODS_SQL)]);
  c.header('Cache-Control', 'no-store');
  return c.json({ methods: methods.results as DutyMethodEntry[], last_history_id: lastHistoryIdOf(cursor) });
});

// The method from a date: { effective_date, method: 'b' | 'c', replaces?, base_history_id? },
// like a default duty entry. Returns { methods }.
app.put('/api/duty-methods', requireAdmin, valid('json', DutyMethodRequest), async (c) => {
  const body = c.req.valid('json');
  const entry = parseDatedEntry(body);
  if (typeof entry === 'string') return c.json({ error: entry }, 400);
  if (body.method !== 'b' && body.method !== 'c') return c.json({ error: 'method must be b or c' }, 400);
  const baseId = parseBaseHistoryId(body.base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  const db = c.var.db;
  const results = await recordedBatch(c, [
    ...entry.replaces ? [db.prepare('DELETE FROM duty_method_history WHERE effective_date = ?').bind(entry.replaces)] : [],
    db.prepare(
      `INSERT INTO duty_method_history (effective_date, method) VALUES (?, ?)
       ON CONFLICT (effective_date) DO UPDATE SET method = excluded.method`
    ).bind(entry.date, body.method),
    db.prepare(DUTY_METHODS_SQL),
  ], savedBase(baseId, ['duty_method', 'tenant']));
  return c.json({ methods: results[results.length - 1].results as DutyMethodEntry[] });
});

app.delete('/api/duty-methods/:date', requireAdmin, valid('query', BaseHistoryQuery), async (c) => {
  const date = c.req.param('date');
  if (!isDateKey(date)) return c.json({ error: 'date must be YYYY-MM-DD' }, 400);
  const baseId = parseBaseHistoryId(c.req.valid('query').base_history_id);
  if (typeof baseId === 'string') return c.json({ error: baseId }, 400);
  const [del, list] = await recordedBatch(c, [
    c.var.db.prepare('DELETE FROM duty_method_history WHERE effective_date = ?').bind(date),
    c.var.db.prepare(DUTY_METHODS_SQL),
  ], savedBase(baseId, ['duty_method', 'tenant']));
  if (del.meta.changes === 0) return c.json({ error: 'No method change on that date' }, 404);
  return c.json({ methods: list.results as DutyMethodEntry[] });
});

// ── Aircraft management routes ────────────────────────────────────────────────

app.get('/api/aircraft', async (c) => {
  return c.json({ aircraft: await queryAircraft(c.var.db, c.req.query('active') === '1') });
});

app.post('/api/aircraft', requireAdmin, valid('json', AircraftCreateRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.tail_number) return c.json({ error: 'tail_number is required' }, 400);
  await c.var.db.prepare('INSERT INTO aircraft (tail_number, name) VALUES (?, ?)')
    .bind(body.tail_number.toUpperCase(), body.name ?? null).run();
  return c.json({ ok: true });
});

app.put('/api/aircraft/:tail', requireAdmin, valid('json', AircraftUpdateRequest), async (c) => {
  const tail = c.req.param('tail');
  const existing = await c.var.db.prepare('SELECT tail_number FROM aircraft WHERE tail_number = ?')
    .bind(tail).first();
  if (!existing) return c.json({ error: 'Aircraft not found' }, 404);

  const body = c.req.valid('json');
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);

  if (has('name')) { sets.push('name = ?'); vals.push(body.name ?? null); }
  if (body.active !== undefined) { sets.push('active = ?'); vals.push(body.active ? 1 : 0); }
  if (has('hobbs_time')) {
    sets.push('hobbs_time = ?'); vals.push(body.hobbs_time ?? null);
    if (!has('hobbs_recorded_at')) { sets.push('hobbs_recorded_at = ?'); vals.push(Math.floor(Date.now() / 1000)); }
  }
  if (has('hobbs_recorded_at')) { sets.push('hobbs_recorded_at = ?'); vals.push(body.hobbs_recorded_at ?? null); }
  if (has('hobbs_correction')) { sets.push('hobbs_correction = ?'); vals.push(body.hobbs_correction!); }
  if (has('tach_time')) {
    sets.push('tach_time = ?'); vals.push(body.tach_time ?? null);
    if (!has('tach_recorded_at')) { sets.push('tach_recorded_at = ?'); vals.push(Math.floor(Date.now() / 1000)); }
  }
  if (has('tach_recorded_at')) { sets.push('tach_recorded_at = ?'); vals.push(body.tach_recorded_at ?? null); }
  if (has('tach_correction')) { sets.push('tach_correction = ?'); vals.push(body.tach_correction!); }
  if (has('maintenance_schedule')) {
    sets.push('maintenance_schedule = ?');
    vals.push(body.maintenance_schedule != null ? JSON.stringify(body.maintenance_schedule) : null);
  }
  if (has('beacon_minor')) {
    const minor = body.beacon_minor ?? null;
    if (minor !== null) {
      const other = await c.var.db.prepare('SELECT tail_number FROM aircraft WHERE beacon_minor = ? AND tail_number != ?')
        .bind(minor, tail).first<{ tail_number: string }>();
      if (other) return c.json({ error: `Beacon minor ${minor} is already ${other.tail_number}'s` }, 409);
    }
    sets.push('beacon_minor = ?'); vals.push(minor);
  }

  if (sets.length === 0) return c.json({ error: 'Nothing to update' }, 400);
  vals.push(tail);
  try {
    await c.var.db.prepare(`UPDATE aircraft SET ${sets.join(', ')} WHERE tail_number = ?`).bind(...vals).run();
  } catch (err) {
    // Another aircraft took the minor between the check above and this write.
    if (String(err).includes('aircraft.beacon_minor')) return c.json({ error: `Beacon minor ${body.beacon_minor} is already another aircraft's` }, 409);
    throw err;
  }
  return c.json({ ok: true });
});

// ── Pilot management routes ───────────────────────────────────────────────────

app.get('/api/pilots', async (c) => {
  return c.json({ pilots: await queryPilots(c.var.db, c.req.query('active') === '1') });
});

app.post('/api/pilots', requireAdmin, valid('json', PilotCreateRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.name) return c.json({ error: 'name is required' }, 400);
  const result = await c.var.db.prepare('INSERT INTO pilots (name) VALUES (?)').bind(body.name).run();
  return c.json({ ok: true, id: result.meta.last_row_id as number });
});

app.put('/api/pilots/:id', requireAdmin, valid('json', PilotUpdateRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid pilot id' }, 400);
  const existing = await c.var.db.prepare('SELECT id FROM pilots WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Pilot not found' }, 404);

  const body = c.req.valid('json');
  // The default duty is dated now, so it's no longer a field of the pilot.
  if (body.default_duty_start !== undefined || body.default_duty_end !== undefined) {
    return c.json({ error: 'Set the default duty with PUT /api/pilots/:id/default-duty' }, 400);
  }
  const sets: string[] = [];
  const vals: (string | number | null)[] = [];
  if (body.name !== undefined) { sets.push('name = ?'); vals.push(body.name); }
  if (body.active !== undefined) { sets.push('active = ?'); vals.push(body.active ? 1 : 0); }
  if (sets.length === 0) return c.json({ error: 'Nothing to update' }, 400);
  vals.push(id);
  await c.var.db.prepare(`UPDATE pilots SET ${sets.join(', ')} WHERE id = ?`).bind(...vals).run();
  return c.json({ ok: true });
});

// ── Presence routes (passive matching, iteration 1) ───────────────────────────
//
// The data-collection test (docs/mobile-app-plan.md, Decision 5, "Iteration 1"): the app
// monitors the fleet's beacons and uploads what the phone observed; nothing matches on it
// yet. The export is what the analysis reads, so it needs no D1 access.

app.get('/api/presence/config', async (c) => {
  const db = c.var.db;
  const [settings, beacons] = await db.batch([
    db.prepare("SELECT key, value FROM settings WHERE key IN ('beacon_uuid', 'beacon_major')"),
    db.prepare('SELECT beacon_minor AS minor, tail_number, name FROM aircraft WHERE beacon_minor IS NOT NULL ORDER BY beacon_minor'),
  ]);
  const byKey = new Map((settings.results as { key: string; value: string }[]).map(r => [r.key, r.value]));
  const uuid = byKey.get('beacon_uuid') || null;
  const majorText = byKey.get('beacon_major');
  return c.json({ uuid, major: majorText ? Number(majorText) : null, beacons: beacons.results });
});

// Any signed-in user, viewers too: it's their own phone's record, and it's tied to them (a
// user's delete removes it). What one user can send is capped per day. A batch's JSON stays
// under D1's 2 MB: each detail is at most 1,000 characters of JSON, about 2 KB re-escaped.
app.post('/api/presence/events', valid('json', PresenceEventsRequest), async (c) => {
  const body = c.req.valid('json');
  const user = c.var.user;
  const db = c.var.db;
  // One statement for the whole batch (D1 counts queries per invocation, and limits a
  // statement's bound parameters): the events go in as one JSON array of rows.
  const rows = body.events.map(e => {
    let detail = e.detail ? JSON.stringify(e.detail) : null;
    if (detail && detail.length > MAX_PRESENCE_DETAIL_LENGTH) {
      // Not ending on half a surrogate pair.
      const head = detail.slice(0, PRESENCE_DETAIL_HEAD).replace(/[\uD800-\uDBFF]$/, '');
      detail = JSON.stringify({ truncated: true, length: detail.length, head });
    }
    return [e.id, e.kind, Math.round(e.t), e.minor ?? null, e.lat ?? null, e.lon ?? null, e.accuracy_m ?? null, e.rssi ?? null, e.battery ?? null, detail];
  });
  if (rows.length) {
    const today = await db.prepare('SELECT COUNT(*) AS n FROM presence_events WHERE user_id = ? AND received_at > ?')
      .bind(user.id, Math.floor(Date.now() / 1000) - DAY_SECS).first<{ n: number }>();
    if ((today?.n ?? 0) + rows.length > MAX_PRESENCE_EVENTS_PER_DAY) {
      return c.json({ error: `More than ${MAX_PRESENCE_EVENTS_PER_DAY} presence events in a day` }, 403);
    }
  }
  const col = (i: number) => `json_extract(j.value, '$[${i}]')`;
  const stmts = [db.prepare(
    `INSERT OR IGNORE INTO presence_events
       (user_id, session_id, client_event_id, kind, t, minor, aircraft_tail, lat, lon, accuracy_m, rssi, battery, detail)
     SELECT ?1, ?2, ${col(0)}, ${col(1)}, ${col(2)}, ${col(3)},
       (SELECT tail_number FROM aircraft WHERE beacon_minor = ${col(3)}),
       ${col(4)}, ${col(5)}, ${col(6)}, ${col(7)}, ${col(8)}, ${col(9)}
     FROM json_each(?3) j ORDER BY j.key`
  ).bind(user.id, user.sessionId, JSON.stringify(rows))];
  // How far the phone's record reaches, stored as a kind = 'as_of' row: only the batch that
  // empties the phone's queue carries it. Never later than now, whatever the phone's clock says.
  // Keyed so a retried request is stored once, and another in the same second isn't lost.
  if (body.as_of != null) {
    const asOf = Math.min(Math.round(body.as_of), Math.floor(Date.now() / 1000));
    stmts.push(db.prepare(
      "INSERT OR IGNORE INTO presence_events (user_id, session_id, client_event_id, kind, t, detail) VALUES (?, ?, ?, 'as_of', ?, ?)"
    ).bind(user.id, user.sessionId, `as_of:${user.sessionId}:${asOf}:${body.events.length}`, asOf, JSON.stringify({ events: body.events.length })));
  }
  const results = await db.batch(stmts);
  return c.json({ ok: true, stored: results[0].meta.changes ?? 0 });
});

app.get('/api/presence/events', requireAdmin, valid('query', PresenceExportQuery), async (c) => {
  const q = c.req.valid('query');
  const now = Math.floor(Date.now() / 1000);
  const parse = (s: string | undefined, fallback: number) => (s === undefined ? fallback : /^\d{1,12}$/.test(s) ? Number(s) : NaN);
  const from = parse(q.from, now - 7 * DAY_SECS);
  const to = parse(q.to, now + DAY_SECS);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return c.json({ error: 'from and to must be Unix seconds' }, 400);
  // The page after the cursor (the last event's "t:id"), in (t, id) order.
  const after = q.after === undefined ? null : /^(\d{1,12}):(\d{1,15})$/.exec(q.after);
  if (q.after !== undefined && !after) return c.json({ error: 'after must be a cursor from the previous page' }, 400);
  const [afterT, afterId] = after ? [Number(after[1]), Number(after[2])] : [from - 1, 0];
  const { results } = await c.var.db.prepare(
    `SELECT e.id, e.user_id, u.name AS user_name, e.session_id, e.client_event_id, e.kind, e.t, e.minor, e.aircraft_tail,
       e.lat, e.lon, e.accuracy_m, e.rssi, e.battery, e.detail, e.received_at
     FROM presence_events e LEFT JOIN users u ON u.id = e.user_id
     WHERE e.t >= ? AND e.t < ? AND (e.t > ? OR (e.t = ? AND e.id > ?))
     ORDER BY e.t, e.id LIMIT ?`
  ).bind(from, to, afterT, afterT, afterId, PRESENCE_EXPORT_PAGE + 1).all<{ id: number; t: number; detail: string | null }>();
  const page = results.slice(0, PRESENCE_EXPORT_PAGE);
  const last = page[page.length - 1];
  const nextCursor = results.length > PRESENCE_EXPORT_PAGE ? `${last.t}:${last.id}` : null;
  return c.json({ from, to, next: nextCursor, events: page.map(r => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })) });
});

// ── Admin routes ──────────────────────────────────────────────────────────────

// Registered with the router itself (defense in depth): whatever the global middleware
// above decides, a route under /api/admin/ never runs without the bearer token.
app.use('/api/admin/*', requireBearer);

/** The optional ?tracker= param: null when absent, undefined when present but not an integer. */
function trackerQuery(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return null;
  return /^\d{1,15}$/.test(raw) ? parseInt(raw, 10) : undefined;
}

const BAD_TRACKER = { error: 'tracker must be an integer' };

app.post('/api/admin/bootstrap', async (c) => {
  let body: { name?: unknown; expires_in_hours?: unknown } = {};
  try { body = await c.req.json(); } catch { /* no body */ }
  if (body === null || typeof body !== 'object') return c.json({ error: 'Invalid body' }, 400);
  const nameRaw = body.name === undefined ? 'Admin' : body.name;
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
  if (name.length < 1 || name.length > 100) return c.json({ error: 'name must be 1-100 characters' }, 400);
  const expiresInHours = body.expires_in_hours === undefined ? 24 : body.expires_in_hours;
  if (typeof expiresInHours !== 'number' || !Number.isFinite(expiresInHours) || expiresInHours < 1 || expiresInHours > 168) {
    return c.json({ error: 'expires_in_hours must be a number from 1 to 168' }, 400);
  }
  const expiresAt = Math.floor(Date.now() / 1000) + Math.floor(expiresInHours * 3600);
  const token = generateToken();
  await c.var.db.prepare(
    `INSERT INTO invite_tokens (token, type, invited_name, invited_role, expires_at) VALUES (?, 'invite', ?, 'admin', ?)`
  ).bind(token, name, expiresAt).run();
  return c.json({ url: `/join/${token}`, token });
});

app.post('/api/admin/wipe-points', async (c) => {
  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  if (trackerId !== null) {
    await c.var.db.batch([
      c.var.db.prepare('DELETE FROM point_flights WHERE flight_id IN (SELECT id FROM flights WHERE tracker_id = ?)').bind(trackerId),
      c.var.db.prepare('DELETE FROM flights WHERE tracker_id = ?').bind(trackerId),
      c.var.db.prepare('DELETE FROM points WHERE tracker_id = ?').bind(trackerId),
    ]);
  } else {
    await c.var.db.batch([
      c.var.db.prepare('DELETE FROM point_flights'),
      c.var.db.prepare('DELETE FROM flights'),
      c.var.db.prepare('DELETE FROM points'),
    ]);
  }
  return c.json({ ok: true });
});

app.post('/api/admin/resegment', async (c) => {
  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  if (trackerId !== null) {
    await resegment(c.var.db, trackerId);
  } else {
    const { results } = await c.var.db.prepare(
      'SELECT id FROM trackers WHERE deleted = 0 ORDER BY id ASC'
    ).all<{ id: number }>();
    for (const row of results) {
      await resegment(c.var.db, row.id);
    }
  }
  const count = await c.var.db.prepare('SELECT COUNT(*) as count FROM flights').first<{ count: number }>();
  return c.json({ ok: true, flights: count?.count ?? 0 });
});

app.post('/api/admin/poll', async (c) => {
  const geocode = c.req.query('geocode') === '1';
  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  const inserted = await pollAllActiveForce(c.var.tenant, trackerId, undefined, { geocode });
  return c.json({ ok: true, inserted });
});

app.post('/api/admin/geocode-pending', async (c) => {
  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  if (trackerId !== null) {
    c.executionCtx.waitUntil(geocodePendingPoints(c.var.tenant, trackerId, 12));
  } else {
    const { results } = await c.var.db.prepare(
      'SELECT id FROM trackers WHERE deleted = 0 ORDER BY id ASC'
    ).all<{ id: number }>();
    c.executionCtx.waitUntil(
      (async () => { for (const r of results) await geocodePendingPoints(c.var.tenant, r.id, 12); })()
    );
  }
  return c.json({ ok: true });
});

app.post('/api/admin/geocode-live', async (c) => {
  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  if (trackerId !== null) {
    c.executionCtx.waitUntil(geocodeLivePoint(c.var.tenant, trackerId));
  } else {
    const { results } = await c.var.db.prepare(
      'SELECT id FROM trackers WHERE deleted = 0 ORDER BY id ASC'
    ).all<{ id: number }>();
    c.executionCtx.waitUntil(
      (async () => { for (const r of results) await geocodeLivePoint(c.var.tenant, r.id); })()
    );
  }
  return c.json({ ok: true });
});

app.post('/api/admin/backfill', async (c) => {
  const d1Str = c.req.query('d1');
  const fromDate = parseDateParam(d1Str);
  if (!fromDate) return c.json({ error: 'd1 must be a date (YYYY-MM-DD)' }, 400);

  // Optional end date: Garmin returns everything from d1 onward in one response, so a
  // long history is backfilled in windows, oldest first.
  const d2Str = c.req.query('d2');
  const toDate = d2Str ? parseDateParam(d2Str) : undefined;
  if (toDate === null) return c.json({ error: 'd2 must be a date (YYYY-MM-DD)' }, 400);

  const trackerId = trackerQuery(c.req.query('tracker'));
  if (trackerId === undefined) return c.json(BAD_TRACKER, 400);
  const inserted = await pollAllActiveForce(c.var.tenant, trackerId, fromDate, { toDate });
  return c.json({ ok: true, inserted, from: d1Str, to: d2Str ?? null });
});

// ── Analytics endpoints ───────────────────────────────────────────────────────

interface AnalyticFlightRow {
  id: number; start_time: number; end_time: number;
  start_lat: number; start_lon: number; end_lat: number; end_lon: number;
}

interface AnalyticPointRow { lat: number; lon: number; flight_id: number; }

app.get('/api/analytics/flights', async (c) => {
  const cacheKey = new Request(c.req.url);
  const cached = await caches.default.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('Cache-Control', 'private, max-age=172800');
    return hit;
  }

  const result = await c.var.db.prepare(`
    SELECT f.id, f.start_time, f.end_time,
           sp.lat AS start_lat, sp.lon AS start_lon,
           ep.lat AS end_lat,   ep.lon AS end_lon
    FROM flights f
    JOIN points sp ON sp.garmin_time = f.start_time AND sp.tracker_id = f.tracker_id
    JOIN points ep ON ep.garmin_time = f.end_time   AND ep.tracker_id = f.tracker_id
    WHERE f.end_time IS NOT NULL
    ORDER BY f.start_time ASC
  `).all<AnalyticFlightRow>();

  // Browsers get `private`; the Workers Cache API skips `private` responses, so the
  // copy stored under cacheKey (a server-side cache, keyed per tenant) says `public`.
  const body = { flights: result.results };
  const cacheCopy = c.json(body);
  cacheCopy.headers.set('Cache-Control', 'public, max-age=172800');
  c.executionCtx.waitUntil(caches.default.put(cacheKey, cacheCopy));
  c.header('Cache-Control', 'private, max-age=172800');
  return c.json(body);
});

app.get('/api/analytics/points', async (c) => {
  const rawStart = parseInt(c.req.query('start') ?? '', 10);
  const rawEnd   = parseInt(c.req.query('end')   ?? '', 10);
  if (isNaN(rawStart) || isNaN(rawEnd)) {
    return c.json({ error: 'Missing required query params: start, end' }, 400);
  }
  if (rawEnd - rawStart > 365 * 86400) {
    return c.json({ error: 'Date range exceeds maximum of 1 year' }, 400);
  }

  const cacheKey = new Request(c.req.url);
  const cached = await caches.default.match(cacheKey);
  if (cached) {
    const hit = new Response(cached.body, cached);
    hit.headers.set('Cache-Control', 'private, max-age=172800');
    return hit;
  }

  const result = await c.var.db.prepare(`
    SELECT p.lat, p.lon, pf.flight_id
    FROM points p
    JOIN point_flights pf ON p.id = pf.point_id
    JOIN flights f ON pf.flight_id = f.id
    WHERE f.start_time >= ? AND f.start_time <= ?
      AND f.end_time IS NOT NULL
    ORDER BY pf.flight_id, p.garmin_time ASC
  `).bind(rawStart, rawEnd).all<AnalyticPointRow>();

  // Browsers get `private`; the Workers Cache API skips `private` responses, so the
  // copy stored under cacheKey (a server-side cache, keyed per tenant) says `public`.
  const body = { points: result.results };
  const cacheCopy = c.json(body);
  cacheCopy.headers.set('Cache-Control', 'public, max-age=172800');
  c.executionCtx.waitUntil(caches.default.put(cacheKey, cacheCopy));
  c.header('Cache-Control', 'private, max-age=172800');
  return c.json(body);
});

// ── Named points endpoint ─────────────────────────────────────────────────────

app.get('/api/named-points', async (c) => {
  const { results } = await c.var.db.prepare(
    'SELECT id, name, lat, lon, max_km FROM named_points'
  ).all<{ id: number; name: string; lat: number; lon: number; max_km: number | null }>();
  const geojson = {
    type: 'FeatureCollection',
    features: results.map(p => ({
      type: 'Feature',
      properties: { id: p.id, name: p.name, maxKm: p.max_km },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    })),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(geojson);
});

app.post('/api/named-points', requireAdmin, valid('json', NamedPointCreateRequest), async (c) => {
  const body = c.req.valid('json');
  const { name, lat, lon } = body;
  if (!name) return c.json({ error: 'name is required' }, 400);
  if (lat === undefined || lon === undefined) return c.json({ error: 'lat and lon are required' }, 400);
  const maxKm = body.max_km ?? null;
  const result = await c.var.db.prepare(
    'INSERT INTO named_points (name, lat, lon, max_km) VALUES (?, ?, ?, ?)'
  ).bind(name, lat, lon, maxKm).run();
  invalidateNamedPointsCache(c.var.tenant.key);
  return c.json({ id: result.meta.last_row_id, name, lat, lon, max_km: maxKm }, 201);
});

app.put('/api/named-points/:id', requireAdmin, valid('json', NamedPointUpdateRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const body = c.req.valid('json');
  const updates: string[] = [];
  const binds: unknown[] = [];
  if (body.name) { updates.push('name = ?'); binds.push(body.name); }
  if ('max_km' in body) { updates.push('max_km = ?'); binds.push(body.max_km ?? null); }
  if (updates.length === 0) return c.json({ error: 'Nothing to update' }, 400);
  binds.push(id);
  const result = await c.var.db.prepare(
    'UPDATE named_points SET ' + updates.join(', ') + ' WHERE id = ?'
  ).bind(...binds).run();
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  invalidateNamedPointsCache(c.var.tenant.key);
  return c.json({ ok: true });
});

app.delete('/api/named-points/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const result = await c.var.db.prepare('DELETE FROM named_points WHERE id = ?').bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  invalidateNamedPointsCache(c.var.tenant.key);
  return c.json({ ok: true });
});

// ── Regions endpoints ─────────────────────────────────────────────────────────

app.get('/api/regions', async (c) => {
  const { results } = await c.var.db.prepare(
    'SELECT id, name, geojson FROM regions'
  ).all<{ id: number; name: string; geojson: string }>();
  const geojson = {
    type: 'FeatureCollection',
    features: results.map(r => ({
      type: 'Feature',
      properties: { id: r.id, Name: r.name },
      geometry: JSON.parse(r.geojson),
    })),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(geojson);
});

app.post('/api/regions', requireAdmin, valid('json', RegionRequest), async (c) => {
  const body = c.req.valid('json');
  if (!body.name) return c.json({ error: 'name required' }, 400);
  if (!body.geojson) return c.json({ error: 'geojson required' }, 400);
  const result = await c.var.db.prepare(
    'INSERT INTO regions (name, geojson) VALUES (?, ?)'
  ).bind(body.name, JSON.stringify(body.geojson)).run();
  return c.json({ id: result.meta.last_row_id, ok: true });
});

app.put('/api/regions/:id', requireAdmin, valid('json', RegionRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const body = c.req.valid('json');
  const updates: string[] = [];
  const binds: unknown[] = [];
  if (body.name) { updates.push('name = ?'); binds.push(body.name); }
  if (body.geojson != null) { updates.push('geojson = ?'); binds.push(JSON.stringify(body.geojson)); }
  if (updates.length === 0) return c.json({ error: 'Nothing to update' }, 400);
  binds.push(id);
  const result = await c.var.db.prepare(
    'UPDATE regions SET ' + updates.join(', ') + ' WHERE id = ?'
  ).bind(...binds).run();
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

app.delete('/api/regions/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid id' }, 400);
  const result = await c.var.db.prepare('DELETE FROM regions WHERE id = ?').bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

// ── Regions import (admin only) ───────────────────────────────────────────────

app.post('/api/regions/import', requireAdmin, valid('json', FeatureCollectionImportRequest), async (c) => {
  const body = c.req.valid('json');
  if (body.type !== 'FeatureCollection' || !body.features) {
    return c.json({ error: 'Expected a GeoJSON FeatureCollection' }, 400);
  }
  const stmts: D1PreparedStatement[] = [c.var.db.prepare('DELETE FROM regions')];
  for (const f of body.features) {
    const name = (f.properties?.Name ?? f.properties?.name) as string | undefined;
    if (typeof name !== 'string' || !name) continue;
    stmts.push(c.var.db.prepare('INSERT INTO regions (name, geojson) VALUES (?, ?)').bind(name, JSON.stringify(f.geometry)));
  }
  await c.var.db.batch(stmts);
  return c.json({ ok: true });
});

// ── Named points import (admin only) ─────────────────────────────────────────

app.post('/api/named-points/import', requireAdmin, valid('json', FeatureCollectionImportRequest), async (c) => {
  const body = c.req.valid('json');
  if (body.type !== 'FeatureCollection' || !body.features) {
    return c.json({ error: 'Expected a GeoJSON FeatureCollection' }, 400);
  }
  const stmts: D1PreparedStatement[] = [c.var.db.prepare('DELETE FROM named_points')];
  for (const f of body.features) {
    const name = f.properties?.name as string | undefined;
    if (typeof name !== 'string' || !name) continue;
    const coords = (f.geometry as { coordinates?: unknown } | null | undefined)?.coordinates;
    if (!Array.isArray(coords) || typeof coords[0] !== 'number' || typeof coords[1] !== 'number') continue;
    const maxKm = typeof f.properties?.maxKm === 'number' ? f.properties.maxKm : null;
    stmts.push(c.var.db.prepare('INSERT INTO named_points (name, lat, lon, max_km) VALUES (?, ?, ?, ?)').bind(name, coords[1], coords[0], maxKm));
  }
  await c.var.db.batch(stmts);
  invalidateNamedPointsCache(c.var.tenant.key);
  return c.json({ ok: true });
});

// ── App Settings endpoints (admin only) ───────────────────────────────────────

app.get('/api/settings', requireAdmin, async (c) => {
  const { results } = await c.var.db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  return c.json(Object.fromEntries(results.map(r => [r.key, r.value])));
});

// What a change of the timezone setting would move: the duty days and default duty entries,
// stored as dates and wall-clock times in it (docs/mobile-app-plan.md, "Times and the
// operator's timezone"). Settings > General asks before saving a new timezone when there are any.
app.get('/api/settings/duty-records', requireAdmin, async (c) => {
  const row = await c.var.db.prepare(
    'SELECT (SELECT COUNT(*) FROM duty_days) AS duty_days, (SELECT COUNT(*) FROM pilot_default_duty) AS default_duties'
  ).first<{ duty_days: number; default_duties: number }>();
  return c.json({ duty_days: row?.duty_days ?? 0, default_duties: row?.default_duties ?? 0 });
});

// Per-key checks for PATCH /api/settings (the ranges are core's, which the forms check too);
// returns the value to store, or an error message.
function validateSetting(key: string, value: string | number): { value: string } | { error: string } {
  if (key === 'app_name') {
    const name = String(value).trim();
    if (name.length < 1 || name.length > APP_NAME_MAX_LENGTH) return { error: `app_name must be 1 to ${APP_NAME_MAX_LENGTH} characters` };
    return { value: name };
  }
  if (key === 'timezone') {
    const tz = String(value).trim();
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { return { error: 'timezone must be a valid IANA time zone' }; }
    return { value: tz };
  }
  const range = SETTING_NUMBER_RANGES[key];
  if (range) {
    const n = typeof value === 'number' ? value : (String(value).trim() === '' ? NaN : Number(value));
    if (!Number.isFinite(n) || n < range[0] || n > range[1]) return { error: `${key} must be a number from ${range[0]} to ${range[1]}` };
    return { value: String(n) };
  }
  if (key === 'pushover_api_token') {
    const t = String(value).trim();
    if (t.length > 200) return { error: 'pushover_api_token is too long' };
    return { value: t };
  }
  // The fleet's iBeacon identity (passive matching; docs/mobile-app-plan.md, Decision 5).
  // Empty clears either.
  if (key === 'beacon_uuid') {
    const u = String(value).trim().toLowerCase();
    if (u !== '' && !BEACON_UUID_RE.test(u)) return { error: 'beacon_uuid must be a UUID (8-4-4-4-12 hex digits)' };
    return { value: u };
  }
  if (key === 'beacon_major') {
    const s = String(value).trim();
    if (s === '') return { value: '' };
    const n = parseBeaconId(s);
    if (n === null) return { error: `beacon_major must be a whole number from 0 to ${BEACON_ID_MAX}` };
    return { value: String(n) };
  }
  if (key === 'setup_dismissed') {
    const v = String(value);
    if (v !== '0' && v !== '1' && v !== '') return { error: 'setup_dismissed must be 0 or 1' };
    return { value: v };
  }
  return { value: String(value) };
}

app.patch('/api/settings', requireAdmin, valid('json', SettingsRequest), async (c) => {
  const ALLOWED_KEYS = new Set(['app_name', 'timezone', 'map_default_lat', 'map_default_lng', 'map_default_zoom', 'gap_alert_minutes', 'gap_alert_stop_minutes', 'pushover_api_token', 'setup_dismissed', 'beacon_uuid', 'beacon_major']);
  const body = c.req.valid('json');
  const stmts: D1PreparedStatement[] = [];
  for (const [key, value] of Object.entries(body)) {
    // Dated now (migration 0002), so not a plain setting.
    if (key === 'duty_method') return c.json({ error: 'Set the duty method with PUT /api/duty-methods' }, 400);
    if (!ALLOWED_KEYS.has(key)) return c.json({ error: `Unknown setting key: ${key}` }, 400);
    const checked = validateSetting(key, value);
    if ('error' in checked) return c.json({ error: checked.error }, 400);
    stmts.push(c.var.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, checked.value));
  }
  if (stmts.length > 0) {
    await c.var.db.batch(stmts);
    invalidateSettingsCache(c.var.tenant.key);
  }
  return c.json({ ok: true });
});

// ── Webhook notification endpoints (admin only) ───────────────────────────────
//
// A target is either a generic webhook (`type: 'webhook'`, delivered to `url`) or a
// Pushover recipient (`type: 'pushover'`, delivered via the tenant's shared
// `pushover_api_token` setting to `pushover_user_key`). `url`/`pushover_user_key` are
// always written together as a pair matching `type` so a row can never end up with a
// type and no corresponding target.

const NOTIFICATION_EVENT_TYPES = new Set(['takeoff', 'landing', 'gap']);

function parseWebhookEvents(events: unknown): string[] | null {
  if (!Array.isArray(events) || events.length === 0) return null;
  const filtered = events.filter((e): e is string => typeof e === 'string' && NOTIFICATION_EVENT_TYPES.has(e));
  return filtered.length > 0 ? filtered : null;
}

app.get('/api/webhooks', requireAdmin, async (c) => {
  // pushover_user_key is intentionally omitted here, same as trackers.credentials in
  // /api/trackers — write-only from the admin's perspective once saved.
  const { results } = await c.var.db.prepare(
    'SELECT id, type, url, label, events, active, created_at, last_triggered_at, last_status, last_error FROM webhooks ORDER BY id ASC'
  ).all<Omit<Webhook, 'pushover_user_key'>>();
  return c.json({ webhooks: results });
});

app.post('/api/webhooks', requireAdmin, valid('json', WebhookCreateRequest), async (c) => {
  const body = c.req.valid('json');

  const type = body.type === 'pushover' ? 'pushover' : 'webhook';
  if (type === 'webhook') {
    if (!body.url) return c.json({ error: 'url is required' }, 400);
    const urlCheck = checkPublicHttpsUrl(body.url, { ownHost: c.var.tenant.host });
    if (!urlCheck.ok) return c.json({ error: `url: ${urlCheck.error}` }, 400);
  } else {
    if (!body.pushover_user_key) return c.json({ error: 'pushover_user_key is required' }, 400);
  }

  const events = body.events === undefined
    ? ['takeoff', 'landing', 'gap']
    : parseWebhookEvents(body.events);
  if (!events) return c.json({ error: 'events must be a non-empty array of takeoff/landing/gap' }, 400);

  const result = await c.var.db.prepare(
    'INSERT INTO webhooks (type, url, pushover_user_key, label, events) VALUES (?, ?, ?, ?, ?)'
  ).bind(
    type,
    type === 'webhook' ? body.url! : '',
    type === 'pushover' ? body.pushover_user_key! : null,
    body.label ?? null,
    JSON.stringify(events),
  ).run();
  return c.json({ ok: true, id: result.meta.last_row_id }, 201);
});

app.put('/api/webhooks/:id', requireAdmin, valid('json', WebhookUpdateRequest), async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid webhook id' }, 400);

  const existing = await c.var.db.prepare(
    'SELECT type, url, pushover_user_key, label, events, active FROM webhooks WHERE id = ?'
  ).bind(id).first<{ type: string; url: string; pushover_user_key: string | null; label: string | null; events: string; active: number }>();
  if (!existing) return c.json({ error: 'Webhook not found' }, 404);

  const body = c.req.valid('json');

  // Merge onto the existing row first so url/pushover_user_key/type are always written
  // together as a consistent triple, never left half-updated by a partial SET list.
  const type = body.type === 'pushover' || body.type === 'webhook' ? body.type : existing.type;
  const url = body.url !== undefined ? body.url : existing.url;
  const pushoverKey = body.pushover_user_key !== undefined ? body.pushover_user_key : existing.pushover_user_key;

  if (type === 'webhook') {
    if (typeof url !== 'string' || !url) return c.json({ error: 'url is required for webhook type' }, 400);
    // Only re-validated when it changes, so a pre-existing http:// hook can still be paused or relabeled.
    if (body.url !== undefined || existing.type !== 'webhook') {
      const urlCheck = checkPublicHttpsUrl(url, { ownHost: c.var.tenant.host });
      if (!urlCheck.ok) return c.json({ error: `url: ${urlCheck.error}` }, 400);
    }
  } else {
    if (typeof pushoverKey !== 'string' || !pushoverKey) return c.json({ error: 'pushover_user_key is required for pushover type' }, 400);
  }

  let events = existing.events;
  if (body.events !== undefined) {
    const parsed = parseWebhookEvents(body.events);
    if (!parsed) return c.json({ error: 'events must be a non-empty array of takeoff/landing/gap' }, 400);
    events = JSON.stringify(parsed);
  }

  const label = Object.prototype.hasOwnProperty.call(body, 'label') ? (body.label ?? null) : existing.label;
  const active = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;

  await c.var.db.prepare(
    'UPDATE webhooks SET type = ?, url = ?, pushover_user_key = ?, label = ?, events = ?, active = ? WHERE id = ?'
  ).bind(
    type,
    type === 'webhook' ? url : '',
    type === 'pushover' ? pushoverKey : null,
    label, events, active, id,
  ).run();
  return c.json({ ok: true });
});

app.delete('/api/webhooks/:id', requireAdmin, async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'Invalid webhook id' }, 400);
  const result = await c.var.db.prepare('DELETE FROM webhooks WHERE id = ?').bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

// ── Scheduled handler ─────────────────────────────────────────────────────────

/** How long a demo tenant keeps its simulated history and idle sessions (the history import loads 30 days). */
const DEMO_RETENTION_SECS = 31 * 24 * 3600;

/**
 * Keeps a demo tenant's storage flat: its trackers add about 2,000 points a day and every
 * demo sign-in makes a session. Deletes the flights that ended before the retention window
 * (with their point links), the points before it that no remaining flight holds, and the
 * demo user's sessions idle that long. Corrections and edit_history stay (they're small, and
 * edit_history is append-only). Never call it for a tenant that isn't a demo.
 */
async function pruneDemoTenant(tenant: Tenant, nowSec: number): Promise<void> {
  if (!tenant.demo) return;
  const cutoff = nowSec - DEMO_RETENTION_SECS;
  const db = tenant.db;
  await db.batch([
    db.prepare('DELETE FROM point_flights WHERE flight_id IN (SELECT id FROM flights WHERE end_time < ?)').bind(cutoff),
    db.prepare('DELETE FROM flights WHERE end_time < ?').bind(cutoff),
    db.prepare('DELETE FROM points WHERE garmin_time < ? AND NOT EXISTS (SELECT 1 FROM point_flights pf WHERE pf.point_id = points.id)').bind(cutoff),
    db.prepare(`DELETE FROM sessions WHERE last_seen_at < ?
                AND user_id = (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'demo_user_id')`).bind(cutoff),
  ]);
}

/**
 * Deletes join tokens (invites, device links, emailed links) a day past their expiry: by then
 * they only refuse. The day keeps /login's daily cap (emailSignInLink) counting them.
 */
async function pruneJoinTokens(tenant: Tenant, nowSec: number): Promise<void> {
  await tenant.db.prepare('DELETE FROM invite_tokens WHERE expires_at < ?').bind(nowSec - DAY_SECS).run();
}

export default {
  fetch: app.fetch,

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    const routing = parseRouting(env);
    if (!routing) {
      console.error('CUSTOMER_ROUTING is not valid JSON; skipping scheduled poll');
      return;
    }

    // Dedupe by binding: several hostnames may alias one customer, who must
    // still be polled exactly once. Keep the first hostname for the User-Agent.
    const byBinding = new Map<string, string>();
    for (const [hostname, bindingName] of Object.entries(routing)) {
      if (!byBinding.has(bindingName)) byBinding.set(bindingName, hostname);
    }

    // Runs every minute (see wrangler.toml); pollAllActive is throttled per-tracker via
    // poll_state so most ticks are a cheap no-op read and the Garmin feed is only actually
    // fetched roughly every POLL_INTERVAL_SECONDS. This replaces the old once-daily forced
    // catch-up: continuous polling means takeoff/landing/gap notifications fire even with
    // no dashboard client open.
    ctx.waitUntil((async () => {
      for (const [bindingName, hostname] of byBinding) {
        const db = tenantDb(env, bindingName);
        if (!db) {
          console.error(`Binding "${bindingName}" not found for host ${hostname}; skipping`);
          continue;
        }
        const tenant: Tenant = { db, key: bindingName, host: hostname, expoAccessToken: env.EXPO_ACCESS_TOKEN, demo: isDemoBinding(env, bindingName) };
        try {
          await pollAllActive(tenant, { geocode: true });
        } catch (err) {
          console.error(`Scheduled poll failed for ${hostname} ("${bindingName}"):`, String(err));
        }
        try {
          await checkAppPushReceipts(tenant);
        } catch (err) {
          console.error(`Push receipt check failed for ${hostname} ("${bindingName}"):`, String(err));
        }
        try {
          await checkAlerts(tenant, event.scheduledTime);
        } catch (err) {
          console.error(`Alert check failed for ${hostname} ("${bindingName}"):`, String(err));
        }
        if (new Date(event.scheduledTime).getUTCMinutes() === 0) {
          try {
            await pruneJoinTokens(tenant, Math.floor(event.scheduledTime / 1000));
          } catch (err) {
            console.error(`Join token pruning failed for ${hostname} ("${bindingName}"):`, String(err));
          }
        }
        // Hourly is often enough: an hour adds about 80 points.
        if (tenant.demo && new Date(event.scheduledTime).getUTCMinutes() === 0) {
          try {
            await pruneDemoTenant(tenant, Math.floor(event.scheduledTime / 1000));
          } catch (err) {
            console.error(`Demo pruning failed for ${hostname} ("${bindingName}"):`, String(err));
          }
        }
      }
    })());
  },
};
