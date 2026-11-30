/**
 * The analytics page's stream graph, short of drawing it: which regions it stacks and in
 * what colors, each bucket's stacked bands, and, given the plot's rectangle, the bands'
 * smoothed SVG paths, the axis ticks and a bucket's values (the web's hover tooltip, the
 * app's tap). The web builds its SVG string and the app its react-native-svg elements
 * from these.
 *
 * Takes the operator's timezone (`tz`), the regions (see regions.ts) and `now` (Unix
 * seconds, the graph's right edge) as parameters.
 */
import type { AccountingFlight } from './accounting';
import { sgComputeData, sgGenerateBuckets, sgResolveInterval } from './analytics';
import type { EndpointWeighting, StreamBucket, StreamInterval } from './analytics';
import { homeBaseNames, isHomeBaseRegion, OTHER_REGION, regionDisplayName } from './regions';
import type { Regions } from './regions';

/** Cycled across the regions table's regions (sorted by name), so the graph follows the live region set. */
export const STREAM_PALETTE = [
  '#f43f5e', '#f97316', '#eab308', '#22c55e', '#14b8a6',
  '#0ea5e9', '#6366f1', '#a855f7', '#84cc16', '#06b6d4', '#f59e0b', '#e11d48',
];
/** Home bases ("… (Base)" regions) draw from their own pink palette, apart from the destinations. */
export const STREAM_HOME_PALETTE = ['#ec4899', '#be185d', '#f9a8d4', '#9d174d'];
const STREAM_FALLBACK_COLOR = '#94a3b8';
/** The bands' fill opacity, so the gridlines show through. */
export const STREAM_BAND_OPACITY = 0.82;

/**
 * Each region's band color by display name: home bases from STREAM_HOME_PALETTE, the
 * others from STREAM_PALETTE, each in name order, so a region's color never changes with
 * the graph's sort order or the filtered totals.
 */
export function streamColors(regions: Regions): Record<string, string> {
  const colors: Record<string, string> = {};
  homeBaseNames(regions).forEach((n, i) => { colors[n] = STREAM_HOME_PALETTE[i % STREAM_HOME_PALETTE.length]; });
  const names = (regions ? regions.features.filter(f => !isHomeBaseRegion(f)).map(f => regionDisplayName(f.properties.Name)) : []).sort();
  names.forEach((n, i) => { colors[n] = STREAM_PALETTE[i % STREAM_PALETTE.length]; });
  return colors;
}

/** The home base toggle's label: the base's name, "Home bases" for several, null (no toggle) for none. */
export function streamHomeBaseLabel(regions: Regions): string | null {
  const bases = homeBaseNames(regions);
  return bases.length === 0 ? null : bases.length === 1 ? bases[0] : 'Home bases';
}

export interface StreamOptions {
  mode: EndpointWeighting;
  /** Each bucket's shares (to 100%) rather than its totals. */
  normalized: boolean;
  interval: StreamInterval | 'auto';
  showHomeBase: boolean;
}

/** The options a stream graph starts with. */
export const STREAM_DEFAULT_OPTIONS: Readonly<StreamOptions> = { mode: 'time', normalized: false, interval: 'auto', showHomeBase: true };

/** A stacked region: its display name and band color. */
export interface StreamSeries {
  name: string;
  color: string;
}

/** A bucket's bands, one per series (lo..hi of the stack, v = hi - lo), and its total. */
export interface StreamStack {
  items: { lo: number; hi: number; v: number }[];
  total: number;
}

export interface StreamModel {
  buckets: StreamBucket[];
  /** Largest contributor first: it stacks at the bottom. */
  series: StreamSeries[];
  stacks: StreamStack[];
  maxTotal: number;
}

const NO_DATA_IN_SELECTION = 'No data in selected range';

/** No graph to draw, and why (the text shown in its place). */
export interface StreamEmpty {
  empty: string;
}

/**
 * The stream graph of the flights from the earliest one's start up to now: the buckets
 * (opts.interval, 'auto' by the range's length), the regions that have any hours or stops
 * (not Other; home bases only with opts.showHomeBase), largest first, and each bucket's stack.
 */
export function streamGraph(
  tz: string, regions: Regions, flights: AccountingFlight[], now: number, opts: StreamOptions,
): StreamModel | StreamEmpty {
  if (!flights.length) return { empty: 'No flight data' };
  const start = flights.reduce((a, f) => Math.min(a, f.start_time), Infinity);
  if (start >= now) return { empty: 'Invalid date range' };

  const buckets = sgGenerateBuckets(tz, start, now, sgResolveInterval(opts.interval, start, now));
  if (!buckets.length) return { empty: 'No data in range' };
  const data = sgComputeData(regions, buckets, start, now, flights, opts.mode);

  const totals: Record<string, number> = {};
  const homeBases = new Set(homeBaseNames(regions));
  for (const d of data) {
    for (const [k, v] of Object.entries(d)) {
      if (k === OTHER_REGION) continue;
      if (homeBases.has(k) && !opts.showHomeBase) continue;
      if ((v || 0) > 0) totals[k] = (totals[k] || 0) + v;
    }
  }
  const names = Object.keys(totals).sort((a, b) => totals[b] - totals[a]);
  if (!names.length) return { empty: NO_DATA_IN_SELECTION };

  const colors = streamColors(regions);
  const series = names.map(name => ({ name, color: colors[name] ?? STREAM_FALLBACK_COLOR }));
  const stacks = data.map(d => {
    let running = 0;
    const items = names.map(r => {
      const v = d[r] || 0; const lo = running; running += v; return { lo, hi: running, v };
    });
    return { items, total: running };
  });
  const maxTotal = stacks.reduce((m, st) => Math.max(m, st.total), 0);
  if (maxTotal === 0) return { empty: NO_DATA_IN_SELECTION };
  return { buckets, series, stacks, maxTotal };
}

/** The plot area the bands fill, in the drawing's coordinates (the axes and legend sit outside it). */
export interface PlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Pt { x: number; y: number }

/** Catmull-rom tension: standard smoothness. */
const TENSION = 1 / 6;

function crSegments(pts: Pt[]) {
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    segs.push({
      cp1x: p1.x + (p2.x - p0.x) * TENSION, cp1y: p1.y + (p2.y - p0.y) * TENSION,
      cp2x: p2.x - (p3.x - p1.x) * TENSION, cp2y: p2.y - (p3.y - p1.y) * TENSION,
      sx: p1.x, sy: p1.y, ex: p2.x, ey: p2.y,
    });
  }
  return segs;
}

const xy = (x: number, y: number) => x.toFixed(1) + ' ' + y.toFixed(1);

/** The catmull-rom curve through the points as cubic beziers, from M at pts[0]. */
function crPath(pts: Pt[]): string {
  if (!pts.length) return '';
  let d = 'M' + xy(pts[0].x, pts[0].y);
  for (const sg of crSegments(pts)) d += ' C' + xy(sg.cp1x, sg.cp1y) + ' ' + xy(sg.cp2x, sg.cp2y) + ' ' + xy(sg.ex, sg.ey);
  return d;
}

/**
 * The exact reverse of crPath(pts), as a suffix from L at the last point back to pts[0]:
 * each bezier traced backwards with its control points swapped.
 */
function crReverseSuffix(pts: Pt[]): string {
  if (!pts.length) return '';
  const last = pts[pts.length - 1];
  let d = ' L' + xy(last.x, last.y);
  for (const sg of crSegments(pts).reverse()) d += ' C' + xy(sg.cp2x, sg.cp2y) + ' ' + xy(sg.cp1x, sg.cp1y) + ' ' + xy(sg.sx, sg.sy);
  return d;
}

/** Contiguous runs of buckets with a non-zero total. */
function nonEmptyRuns(stacks: StreamStack[]): { start: number; end: number }[] {
  const runs = [];
  let start = -1;
  for (let j = 0; j < stacks.length; j++) {
    if (stacks[j].total > 0) { if (start < 0) start = j; }
    else if (start >= 0) { runs.push({ start, end: j - 1 }); start = -1; }
  }
  if (start >= 0) runs.push({ start, end: stacks.length - 1 });
  return runs;
}

const bucketWidth = (model: StreamModel, rect: PlotRect) => rect.width / model.buckets.length;
const bucketCenter = (model: StreamModel, rect: PlotRect, j: number) => rect.left + (j + 0.5) * bucketWidth(model, rect);
const plotY = (rect: PlotRect, frac: number) => rect.top + rect.height * (1 - Math.max(0, Math.min(1, frac)));

/** Bucket j's column in the plot (the app's highlight of a tapped bucket). */
export function streamBucketSpan(model: StreamModel, rect: PlotRect, j: number): { left: number; width: number } {
  const width = bucketWidth(model, rect);
  return { left: rect.left + j * width, width };
}

/** A run's band for series ri: its upper edge forward, its lower edge back, held flat to the run's edges. */
function runPath(model: StreamModel, rect: PlotRect, normalized: boolean, ri: number, run: { start: number; end: number }): string {
  const { stacks, maxTotal } = model;
  const frac = (v: number, total: number) => normalized ? (total > 0 ? v / total : 0) : v / maxTotal;
  const at = (key: 'lo' | 'hi', x: number, j: number) => ({ x, y: plotY(rect, frac(stacks[j].items[ri][key], stacks[j].total)) });
  const edge = (key: 'lo' | 'hi') => [
    at(key, streamBucketSpan(model, rect, run.start).left, run.start),
    ...stacks.slice(run.start, run.end + 1).map((_, k) => at(key, bucketCenter(model, rect, run.start + k), run.start + k)),
    at(key, streamBucketSpan(model, rect, run.end + 1).left, run.end),
  ];
  return crPath(edge('hi')) + crReverseSuffix(edge('lo')) + ' Z';
}

/**
 * Each series' band as closed SVG paths, in the series' order: one path per run of buckets
 * (normalized, the graph splits at empty buckets so it has vertical edges rather than a
 * taper to zero; absolute, one run over every bucket). Each band's upper edge runs forward
 * and its lower edge back along the same curve as the band below's upper edge, so the
 * stacked bands meet without gaps; the first and last values are held flat to the run's edges.
 */
export function streamBandPaths(model: StreamModel, normalized: boolean, rect: PlotRect): string[][] {
  const runs = normalized ? nonEmptyRuns(model.stacks) : [{ start: 0, end: model.stacks.length - 1 }];
  return model.series.map((_, ri) => runs.map(run => runPath(model, rect, normalized, ri, run)));
}

/** An axis tick: its position along the axis (y for the value axis, x for the time axis) and label. */
export interface StreamTick {
  at: number;
  label: string;
}

/** Hours to one decimal under 10, whole from 10. */
const hoursText = (v: number) => v < 10 ? v.toFixed(1) : String(Math.round(v));

/** The value axis' gridlines, bottom up: up to 5 steps, 35 apart or more (one in a shorter plot); %, hours ("1.5h", "12h") or stops. */
export function streamYTicks(model: StreamModel, opts: StreamOptions, rect: PlotRect): StreamTick[] {
  const steps = Math.max(1, Math.min(5, Math.floor(rect.height / 35)));
  const ticks = [];
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    let label;
    if (opts.normalized) {
      label = Math.round(frac * 100) + '%';
    } else {
      const v = frac * model.maxTotal;
      label = opts.mode === 'time' ? hoursText(v) + 'h' : String(Math.round(v));
    }
    ticks.push({ at: plotY(rect, frac), label });
  }
  return ticks;
}

/** The time axis' labeled buckets: every nth, so the labels are about 55 apart or more. */
export function streamXTicks(model: StreamModel, rect: PlotRect): StreamTick[] {
  const maxTicks = Math.max(2, Math.floor(rect.width / 55));
  const step = Math.max(1, Math.ceil(model.buckets.length / maxTicks));
  const ticks = [];
  for (let j = 0; j < model.buckets.length; j += step) ticks.push({ at: bucketCenter(model, rect, j), label: model.buckets[j].label });
  return ticks;
}

/** The bucket under x, or null outside the plot. */
export function streamBucketAt(model: StreamModel, rect: PlotRect, x: number): number | null {
  if (x < rect.left || x > rect.left + rect.width) return null;
  return Math.max(0, Math.min(model.buckets.length - 1, Math.floor((x - rect.left) / bucketWidth(model, rect))));
}

/** A value as the bucket's readout shows it: its share of total ("12.5%"; total above 0), hours ("1.5 h", "12 h") or stops. */
export function streamValueLabel(v: number, total: number, opts: StreamOptions): string {
  if (opts.normalized) return (v / total * 100).toFixed(1) + '%';
  if (opts.mode === 'time') return hoursText(v) + ' h';
  return String(Math.round(v));
}

/** A bucket's label and its non-zero series with their value labels, largest first (none for an empty bucket). */
export interface StreamBucketValues {
  label: string;
  values: (StreamSeries & { value: string })[];
}

export function streamBucketValues(model: StreamModel, j: number, opts: StreamOptions): StreamBucketValues {
  const st = model.stacks[j];
  const values = model.series
    .map((s, ri) => ({ ...s, v: st.items[ri].v }))
    .filter(x => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .map(({ v, ...s }) => ({ ...s, value: streamValueLabel(v, st.total, opts) }));
  return { label: model.buckets[j].label, values };
}
