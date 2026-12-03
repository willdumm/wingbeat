// The dashboard's flight list (src/dashboard/scripts/flight-list.ts, appendFlightMonths): months
// over days over rows, which of them are open (core's flight-list), a closed month's days built
// only once it's opened, and a filtered list's headings as plain labels. The script text runs in
// a node:vm context, as on the page, against a small stub DOM: only what the chunk touches.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreBundlePlugin } from '../scripts/build-core.mjs';
import { TZ } from './core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const bundle = await build({
  stdin: {
    contents: `
      export { coreBundle } from './src/shared/core-bundle';
      export { htmlEscapeScript } from './src/shared/html';
      export { flightEditsScript } from './src/shared/flight-edits';
      export { dashboardScriptsHelpers } from './src/dashboard/scripts/helpers';
      export { dashboardScriptsFlightListRender } from './src/dashboard/scripts/flight-list';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  loader: { '.svg': 'text' },
  plugins: [coreBundlePlugin()],
  logLevel: 'warning',
});
const scripts = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

/** An element with what the chunk uses: children, attributes, dataset, style, listeners. */
class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], parent: null, attrs: {}, dataset: {}, style: {}, listeners: {}, className: '', textContent: '', innerHTML: '' });
  }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); for (const o of observers) if (o.target === this && o.attrs.includes(k)) o.fn(); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  click() { for (const fn of this.listeners.click ?? []) fn({ stopPropagation() {} }); }
  querySelector() { return new El('div'); }
}
const observers = [];

function loadList() {
  const context = vm.createContext({
    window: { APP_SETTINGS: { timezone: TZ, appName: 'Test' }, addEventListener: () => {} },
    document: { createElement: (tag) => new El(tag) },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe(target, { attributeFilter }) { observers.push({ target, attrs: attributeFilter, fn: this.fn }); } },
    console,
  });
  const source = [
    scripts.coreBundle, scripts.htmlEscapeScript(), scripts.flightEditsScript(),
    scripts.dashboardScriptsHelpers(), scripts.dashboardScriptsFlightListRender(),
  ].join('\n');
  vm.runInContext(source, context, { filename: 'flight-list.js' });
  return vm.runInContext('({ appendFlightMonths, NOTHING_OPEN })', context);
}

const { appendFlightMonths, NOTHING_OPEN } = loadList();

// Noon in Anchorage (AKDT, UTC-8) on a date.
const noon = (date) => Date.parse(date + 'T20:00:00Z') / 1000;
let nextId = 1;
const flight = (date) => ({ id: nextId++, start_time: noon(date), end_time: noon(date) + 3600 });
// Newest first, as the list gets them.
const FLIGHTS = ['2026-07-03', '2026-07-02', '2026-07-01', '2026-06-30', '2026-06-01', '2026-05-15'].map(flight);

function render(filtered, { open = NOTHING_OPEN, flights = FLIGHTS } = {}) {
  observers.length = 0;
  const list = new El('div');
  let state = open;
  let sets = 0;
  const mapped = [];
  appendFlightMonths(list, flights, {
    filtered,
    getOpen: () => state,
    setOpen: (s) => { state = s; sets++; },
    buildItem: (f) => { const el = new El('div'); el.dataset.id = f.id; return el; },
    onMapAll: (group, chrono) => mapped.push([group.dayKey, chrono.map((f) => f.id)]),
  });
  // list's children pair up: a month's heading, then its body (day headings and day bodies).
  const months = [];
  for (let i = 0; i < list.children.length; i += 2) {
    const [heading, body] = list.children.slice(i, i + 2);
    const days = [];
    for (let j = 0; j < body.children.length; j += 2) {
      const [dh, db] = body.children.slice(j, j + 2);
      days.push({ heading: dh, key: dh.dataset.dayKey, open: db.style.display !== 'none', rows: db.children.length, ids: db.children.map((r) => r.dataset.id) });
    }
    months.push({ heading, body, key: heading.dataset.monthKey, open: body.style.display !== 'none', days });
  }
  return { months, mapped, state: () => state, sets: () => sets };
}

const chevronOf = (heading) => heading.children.find((c) => c.className === 'chevron');

describe('appendFlightMonths', () => {
  test('the newest three days and their months open; a closed month’s days wait until it opens', () => {
    const { months } = render(false);
    assert.deepEqual(months.map((m) => [m.key, m.open]), [['2026-07', true], ['2026-06', false], ['2026-05', false]]);
    assert.deepEqual(months[0].days.map((d) => [d.key, d.open, d.rows]), [['2026-07-03', true, 1], ['2026-07-02', true, 1], ['2026-07-01', true, 1]]);
    assert.deepEqual([months[1].body.children.length, months[2].body.children.length], [0, 0], 'closed months’ days aren’t built');
    assert.equal(chevronOf(months[2].heading).getAttribute('aria-expanded'), 'false');
  });

  test('a tap on a heading opens or closes it, builds a closed month’s days, and stores the change', () => {
    const { months, state } = render(false);
    months[1].heading.click();
    assert.equal(months[1].body.style.display, '');
    const juneDays = months[1].body.children.filter((c) => c.dataset.dayKey);
    assert.deepEqual(juneDays.map((c) => c.dataset.dayKey), ['2026-06-30', '2026-06-01']);
    assert.equal(months[1].body.children[1].style.display, 'none', 'its days are closed');
    assert.ok(state().months.has('2026-06'));
    assert.equal(chevronOf(months[1].heading).getAttribute('aria-expanded'), 'true');
    months[0].days[0].heading.click();
    assert.ok(!state().days.has('2026-07-03'));
    assert.equal(chevronOf(months[0].days[0].heading).getAttribute('aria-expanded'), 'false');
  });

  test('"Map all" maps a day’s flights oldest first', () => {
    const [a, b] = [flight('2026-07-03'), flight('2026-07-03')];
    b.start_time -= 3600;
    const { months, mapped } = render(false, { flights: [a, b] });
    months[0].days[0].heading.children.find((c) => c.className.includes('day-view-btn')).click();
    assert.deepEqual(JSON.parse(JSON.stringify(mapped)), [['2026-07-03', [b.id, a.id]]], 'compared as plain arrays: chrono is the vm realm’s');
  });

  test('flights out of order still make one day a date', () => {
    const [a, b, c] = [flight('2026-07-03'), flight('2026-07-02'), flight('2026-07-03')];
    c.start_time -= 3600;
    const { months } = render(false, { flights: [a, b, c] });
    assert.deepEqual(months[0].days.map((d) => [d.key, d.ids]), [['2026-07-03', [a.id, c.id]], ['2026-07-02', [b.id]]]);
  });

  test('filtered: everything open, headings without a chevron or a tap, and nothing counted as shown', () => {
    const { months, sets } = render(true);
    assert.ok(months.every((m) => m.open && m.days.every((d) => d.open)));
    const headings = months.flatMap((m) => [m.heading, ...m.days.map((d) => d.heading)]);
    assert.ok(headings.every((h) => h.dataset.static === 'true' && !chevronOf(h) && !h.listeners.click));
    assert.equal(sets(), 0);
  });

  test('once the filter is cleared, the newest three days open as the first time', () => {
    let { state } = render(true);
    ({ state } = render(false, { open: state() }));
    assert.deepEqual([...state().days].sort(), ['2026-07-01', '2026-07-02', '2026-07-03']);
  });
});
