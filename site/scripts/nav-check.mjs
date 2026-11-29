#!/usr/bin/env node
// Checks settings' navigation in a real browser (npm run check:nav), which npm test's vm
// harness can't (no DOM, history or matchMedia): open and close, Back and Forward, deep links,
// the row menu, a detail view opened from the page, a phone's list → page drill-down, an
// aircraft rename, and a viewer's fallback from an admin page. Boots the app with
// local-app.mjs. Prints PASS/FAIL per check and exits 1 on any failure.

import { withLocalApp } from './local-app.mjs';

const PORT = 8798;
const PHONE = { width: 390, height: 844 };
let failed = false;
const check = (name, ok, detail = '') => {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

// Settings' state as the page sees it, defined in every page as window.__nav so that both
// page.evaluate and page.waitForFunction (which can't reach this script's functions) use it.
function navHelpers() {
  window.__nav = {
    isOpen: () => !document.getElementById('settings-modal').classList.contains('hidden'),
    // The page shown; null for a phone's list.
    pageShown: () => [...document.querySelectorAll('.settings-page')].find((el) => !el.hidden)?.dataset.page ?? null,
    usersLinkHidden: () => document.querySelector('.settings-nav-item[data-page="users"]').hidden,
    backHidden: () => document.getElementById('settings-nav-back').classList.contains('hidden'),
  };
}

// Waits for the state a check is about to assert. If it never comes, the section stops there
// (with one FAIL naming the wait), since the checks after it would read stale state.
async function until(p, label, pred, arg) {
  try { await p.waitForFunction(pred, arg, { timeout: 5000 }); } catch { throw new Error(`timed out waiting for ${label}`); }
}
// Settings open (or closed) with this hash; a page (or the phone's list, null) shown.
const untilState = (p, state) => until(p, JSON.stringify(state), ({ open, hash, page }) =>
  __nav.isOpen() === open && (hash === undefined || location.hash === hash) && (page === undefined || __nav.pageShown() === page), state);

await withLocalApp({ port: PORT }, async (ctx) => {
  ctx.setDefaultTimeout(10000);
  await ctx.addInitScript(navHelpers);
  const errors = [];
  // Runs one numbered section on a fresh page. A throw (a wait that times out, a click whose
  // element never shows up) fails that section and moves on to the next.
  const section = async (name, viewport, fn) => {
    let p;
    try {
      p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.setViewportSize(viewport ?? { width: 1280, height: 900 });
      await fn(p);
    } catch (e) {
      check(`${name} ran to the end`, false, e.message.split('\n')[0]);
    } finally {
      await p?.close();
    }
  };
  const open = (p) => p.evaluate(() => __nav.isOpen());
  const shownPage = (p) => p.evaluate(() => __nav.pageShown());

  await section('1. open, pick a page, close', null, async (p) => {
    // Hold /api/me so the admin links can be seen before the role is known.
    let releaseMe;
    const meHeld = new Promise((res) => { releaseMe = res; });
    await p.route('**/api/me', async (r) => { await meHeld; await r.continue(); });
    await p.goto('/');
    await p.waitForLoadState('networkidle');
    await p.click('#settings-btn');
    await until(p, 'settings open', () => __nav.isOpen());
    check('admin links hidden before the role is known', await p.evaluate(() => __nav.usersLinkHidden()));
    releaseMe();
    await until(p, 'admin links shown', () => !__nav.usersLinkHidden());
    check('admin links shown to an admin once known', !(await p.evaluate(() => __nav.usersLinkHidden())));
    check('button opens settings with a #settings URL', (await open(p)) && /#settings/.test(p.url()), p.url());
    await p.click('.settings-nav-item[data-page="aircraft"]');
    await untilState(p, { open: true, hash: '#settings/aircraft', page: 'aircraft' });
    check('sidebar link shows the page and names it in the URL', (await shownPage(p)) === 'aircraft' && p.url().endsWith('#settings/aircraft'), p.url());
    await p.click('#settings-modal-close');
    await untilState(p, { open: false, hash: '' });
    check('close hides settings and clears the hash', !(await open(p)) && !p.url().includes('#settings'), p.url());
    await p.goForward();
    await untilState(p, { open: true });
    check('Forward reopens settings', await open(p), p.url());
    await p.goBack();
    await untilState(p, { open: false });
    check('Back closes it again', !(await open(p)), p.url());
  });

  await section('2. deep link and row menu', null, async (p) => {
    await p.goto('/#settings/trackers');
    await untilState(p, { open: true, page: 'trackers' });
    check('deep link opens the page', (await open(p)) && (await shownPage(p)) === 'trackers', String(await shownPage(p)));
    // Row menu: inside the dialog; Escape returns focus to its button; Edit opens the form.
    const btn = p.locator('#settings-tracker-list .row-menu-btn').first();
    await btn.click();
    check('row menu opens', await p.locator('.row-menu').isVisible());
    check('row menu is inside the dialog', await p.evaluate(() => !!document.querySelector('#settings-modal .row-menu')));
    await p.keyboard.press('End');
    const lastFocused = await p.evaluate(() => document.activeElement === [...document.querySelectorAll('.row-menu-item:not(:disabled)')].at(-1));
    check('End focuses the last item', lastFocused);
    await p.keyboard.press('Escape');
    check('Escape closes and refocuses the button', !(await p.locator('.row-menu').count()) && await btn.evaluate((b) => document.activeElement === b));
    await btn.click();
    await p.locator('.row-menu-item', { hasText: 'Edit' }).click();
    const form = p.locator('#settings-tracker-list .settings-edit-form');
    await form.waitFor();
    check('Edit opens the inline form and hides the row control', await form.count() === 1
      && await p.evaluate(() => document.querySelector('#settings-tracker-list .settings-aircraft-row.editing .settings-aircraft-actions').style.display === 'none'));
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    check('Cancel closes it', await form.count() === 0
      && await p.locator('#settings-tracker-list .settings-aircraft-row.editing').count() === 0);
    await p.click('#settings-modal-close');
    await untilState(p, { open: false, hash: '' });
    check('close after a deep link hides settings', !(await open(p)) && !p.url().includes('#settings'), p.url());
  });

  await section('3. detail view', null, async (p) => {
    // A detail view opened from the page keeps the URL, and Back closes it.
    await p.goto('/');
    await p.waitForLoadState('networkidle');
    const before = p.url();
    await p.click('#edit-flights-btn');
    await untilState(p, { open: true });
    check('detail view opens settings, URL unchanged', (await open(p)) && p.url() === before, p.url());
    await p.goBack();
    await untilState(p, { open: false });
    check('Back closes the detail view and settings', !(await open(p)) && p.url() === before, p.url());
  });

  await section('4. phone drill-down', PHONE, async (p) => {
    await p.goto('/');
    await p.waitForLoadState('networkidle');
    await p.evaluate(() => document.getElementById('settings-btn').click());
    await untilState(p, { open: true, hash: '#settings', page: null });
    check('phone opens on the list', (await shownPage(p)) === null && p.url().endsWith('#settings'), p.url() + ' ' + await shownPage(p));
    await p.click('.settings-nav-item[data-page="appearance"]');
    await untilState(p, { open: true, hash: '#settings/appearance', page: 'appearance' });
    check('phone page slides in', (await shownPage(p)) === 'appearance' && p.url().endsWith('#settings/appearance'), p.url());
    await p.click('#settings-nav-back');
    await untilState(p, { open: true, page: null });
    check('header Back returns to the list', (await shownPage(p)) === null && (await open(p)), p.url());
    await p.click('#settings-modal-close');
    await untilState(p, { open: false, hash: '' });
    check('phone close', !(await open(p)) && !p.url().includes('#settings'), p.url());
  });

  await section('5. viewer at an admin page', null, async (p) => {
    // A viewer asking for an admin page gets the default one.
    await p.route('**/api/me', async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      await r.fulfill({ response: res, json: { ...body, role: 'viewer', user: body.user ? { ...body.user, role: 'viewer' } : undefined } });
    });
    const me = p.waitForResponse('**/api/me');
    await p.goto('/#settings/users');
    await me;
    await until(p, 'another page shown', () => ![null, 'users'].includes(__nav.pageShown()));
    check('viewer at an admin page falls back', (await shownPage(p)) !== 'users'
      && await p.evaluate(() => __nav.usersLinkHidden()), String(await shownPage(p)));
  });

  await section('6. phone loaded at #settings', PHONE, async (p) => {
    // Header Back from a page steps back, and close drops the hash.
    await p.goto('/#settings');
    await untilState(p, { open: true, hash: '#settings', page: null });
    const len0 = await p.evaluate(() => history.length);
    await p.click('.settings-nav-item[data-page="appearance"]');
    await untilState(p, { open: true, page: 'appearance' });
    await p.click('#settings-nav-back');
    await untilState(p, { open: true, hash: '#settings', page: null });
    check('loaded at the list: header Back steps back to the list', (await shownPage(p)) === null && p.url().endsWith('#settings'), p.url());
    const len = await p.evaluate(() => history.length);
    const fromList = await p.evaluate(() => history.state?.wbFromList ?? null);
    check('loaded at the list: no extra history entry', len === len0 + 1 && !fromList, `history.length ${len0} → ${len}, wbFromList ${fromList}`);
    await p.click('.settings-nav-item[data-page="appearance"]');
    await untilState(p, { open: true, page: 'appearance' });
    await p.click('#settings-modal-close');
    await untilState(p, { open: false, hash: '' });
    check('loaded at the list: close from a page clears the hash', !(await open(p)) && !p.url().includes('#settings'), p.url());
  });

  await section('7. aircraft rename', null, async (p) => {
    // Renaming an aircraft retitles its view, and navigation still works.
    await p.goto('/#settings/aircraft');
    await p.locator('#settings-aircraft-list .settings-aircraft-row').first().click();
    await p.fill('#ac-name-input', 'Renamed Bird');
    await p.click('#ac-name-save');
    await until(p, 'view retitled', () => document.getElementById('settings-nav-title-text')?.textContent?.includes('Renamed Bird'));
    const titleText = await p.evaluate(() => document.getElementById('settings-nav-title-text')?.textContent ?? null);
    check('rename retitles the view, header intact', !!titleText && titleText.includes('Renamed Bird')
      && !!(await p.evaluate(() => document.getElementById('settings-nav-brand'))), String(titleText));
    await p.click('#settings-nav-back');
    await until(p, 'back on the page', () => __nav.pageShown() === 'aircraft' && __nav.backHidden());
    check('Back after a rename returns to the page', (await shownPage(p)) === 'aircraft' && await p.evaluate(() => __nav.backHidden()));
  });

  check('no page errors', errors.length === 0, errors.join(' | '));
});

if (failed) process.exit(1);
