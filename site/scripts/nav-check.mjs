#!/usr/bin/env node
// Checks settings' navigation in a real browser (npm run check:nav), which npm test's vm
// harness can't (no DOM, history or matchMedia): open and close, Back and Forward, deep links,
// the row menu, a detail view opened from the page, a phone's list → page drill-down, an
// aircraft rename, and a viewer's fallback from an admin page. Boots the app with
// local-app.mjs. Prints PASS/FAIL per check and exits 1 on any failure.

import { withLocalApp } from './local-app.mjs';

const PORT = 8798;
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

await withLocalApp({ port: PORT }, async (ctx) => {
  const errors = [];
  const newPage = async (viewport = { width: 1280, height: 900 }) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.setViewportSize(viewport);
    return p;
  };
  const open = (p) => p.evaluate(() => !document.getElementById('settings-modal').classList.contains('hidden'));
  const shownPage = (p) => p.evaluate(() => [...document.querySelectorAll('.settings-page')].find((el) => !el.hidden)?.dataset.page ?? null);

  // 1. Open from the button, pick a page, close.
  let p = await newPage();
  await p.goto('/');
  await p.waitForLoadState('networkidle');
  // Delay /api/me so the admin links can be seen before the role is known.
  await p.route('**/api/me', async (r) => { await new Promise((res) => setTimeout(res, 800)); await r.continue(); });
  await p.click('#settings-btn');
  await p.waitForTimeout(150);
  const usersHiddenEarly = await p.evaluate(() => document.querySelector('.settings-nav-item[data-page="users"]').hidden);
  check('admin links hidden before the role is known', usersHiddenEarly);
  await p.waitForTimeout(1500);
  check('admin links shown to an admin once known', !(await p.evaluate(() => document.querySelector('.settings-nav-item[data-page="users"]').hidden)));
  check('button opens settings with a #settings URL', (await open(p)) && /#settings/.test(p.url()), p.url());
  await p.click('.settings-nav-item[data-page="aircraft"]');
  await p.waitForTimeout(200);
  check('sidebar link shows the page and names it in the URL', (await shownPage(p)) === 'aircraft' && p.url().endsWith('#settings/aircraft'), p.url());
  await p.click('#settings-modal-close');
  await p.waitForTimeout(500);
  check('close hides settings and clears the hash', !(await open(p)) && !p.url().includes('#settings'), p.url());
  await p.goForward();
  await p.waitForTimeout(800);
  check('Forward reopens settings', await open(p), p.url());
  await p.goBack();
  await p.waitForTimeout(500);
  check('Back closes it again', !(await open(p)), p.url());
  await p.close();

  // 2. Deep link, then close.
  p = await newPage();
  await p.goto('/#settings/trackers');
  await p.waitForTimeout(2500);
  check('deep link opens the page', (await open(p)) && (await shownPage(p)) === 'trackers', String(await shownPage(p)));
  // 3. Row menu: Escape returns focus to its button; Edit opens the form.
  const btn = p.locator('#settings-tracker-list .row-menu-btn').first();
  await btn.click();
  check('row menu opens', await p.locator('.row-menu').isVisible());
  await p.keyboard.press('End');
  const lastFocused = await p.evaluate(() => document.activeElement === [...document.querySelectorAll('.row-menu-item:not(:disabled)')].at(-1));
  check('End focuses the last item', lastFocused);
  await p.keyboard.press('Escape');
  check('Escape closes and refocuses the button', !(await p.locator('.row-menu').count()) && await btn.evaluate((b) => document.activeElement === b));
  await btn.click();
  await p.locator('.row-menu-item', { hasText: 'Edit' }).click();
  await p.waitForTimeout(200);
  check('Edit opens the inline form and hides the row control', await p.locator('#settings-tracker-list .settings-edit-form').count() === 1
    && await p.evaluate(() => document.querySelector('#settings-tracker-list .settings-aircraft-row.editing .settings-aircraft-actions').style.display === 'none'));
  await p.locator('#settings-tracker-list .settings-edit-form .settings-cancel-btn, #settings-tracker-list .settings-edit-form button:has-text("Cancel")').first().click();
  check('Cancel closes it', await p.locator('#settings-tracker-list .settings-edit-form').count() === 0
    && await p.locator('#settings-tracker-list .settings-aircraft-row.editing').count() === 0);
  await p.click('#settings-modal-close');
  await p.waitForTimeout(500);
  check('close after a deep link hides settings', !(await open(p)) && !p.url().includes('#settings'), p.url());
  await p.close();

  // 4. A detail view opened from the page: keeps the URL, Back closes.
  p = await newPage();
  await p.goto('/');
  await p.waitForLoadState('networkidle');
  const before = p.url();
  await p.click('#edit-flights-btn');
  await p.waitForTimeout(1000);
  check('detail view opens settings, URL unchanged', (await open(p)) && p.url() === before, p.url());
  await p.goBack();
  await p.waitForTimeout(800);
  check('Back closes the detail view and settings', !(await open(p)) && p.url() === before, p.url());
  await p.close();

  // 5. Phone: list, page, Back.
  p = await newPage({ width: 390, height: 844 });
  await p.goto('/');
  await p.waitForLoadState('networkidle');
  await p.evaluate(() => document.getElementById('settings-btn').click());
  await p.waitForTimeout(1500);
  check('phone opens on the list', (await shownPage(p)) === null && p.url().endsWith('#settings'), p.url() + ' ' + await shownPage(p));
  await p.click('.settings-nav-item[data-page="appearance"]');
  await p.waitForTimeout(500);
  check('phone page slides in', (await shownPage(p)) === 'appearance' && p.url().endsWith('#settings/appearance'), p.url());
  await p.click('#settings-nav-back');
  await p.waitForTimeout(500);
  check('header Back returns to the list', (await shownPage(p)) === null && (await open(p)), p.url());
  await p.click('#settings-modal-close');
  await p.waitForTimeout(600);
  check('phone close', !(await open(p)) && !p.url().includes('#settings'), p.url());
  await p.close();

  // 6. A viewer asking for an admin page gets the default one.
  p = await newPage();
  await p.route('**/api/me', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    await r.fulfill({ response: res, json: { ...body, role: 'viewer', user: body.user ? { ...body.user, role: 'viewer' } : undefined } });
  });
  await p.goto('/#settings/users');
  await p.waitForTimeout(2500);
  check('viewer at an admin page falls back', (await shownPage(p)) !== 'users'
    && await p.evaluate(() => document.querySelector('.settings-nav-item[data-page="users"]').hidden), String(await shownPage(p)));
  await p.close();

  // 7. Phone loaded at #settings: header Back from a page steps back, close drops the hash.
  p = await newPage({ width: 390, height: 844 });
  await p.goto('/#settings');
  await p.waitForTimeout(2500);
  const len0 = await p.evaluate(() => history.length);
  await p.click('.settings-nav-item[data-page="appearance"]');
  await p.waitForTimeout(500);
  await p.click('#settings-nav-back');
  await p.waitForTimeout(500);
  check('loaded at the list: header Back steps back (no extra entry)', (await shownPage(p)) === null && p.url().endsWith('#settings')
    && await p.evaluate(() => history.length) === len0 + 1 && await p.evaluate(() => !history.state?.wbFromList), p.url());
  await p.click('.settings-nav-item[data-page="appearance"]');
  await p.waitForTimeout(500);
  await p.click('#settings-modal-close');
  await p.waitForTimeout(800);
  check('loaded at the list: close from a page clears the hash', !(await open(p)) && !p.url().includes('#settings'), p.url());
  await p.close();

  // 8. Renaming an aircraft retitles its view, and navigation still works.
  p = await newPage();
  await p.goto('/#settings/aircraft');
  await p.waitForTimeout(2500);
  await p.locator('#settings-aircraft-list .settings-aircraft-row').first().click();
  await p.waitForTimeout(800);
  await p.fill('#ac-name-input', 'Renamed Bird');
  await p.click('#ac-name-save');
  await p.waitForTimeout(1000);
  const titleText = await p.evaluate(() => document.getElementById('settings-nav-title-text')?.textContent ?? null);
  check('rename retitles the view, header intact', !!titleText && titleText.includes('Renamed Bird')
    && !!(await p.evaluate(() => document.getElementById('settings-nav-brand'))), String(titleText));
  await p.click('#settings-nav-back');
  await p.waitForTimeout(500);
  check('Back after a rename returns to the page', (await shownPage(p)) === 'aircraft'
    && await p.evaluate(() => document.getElementById('settings-nav-back').classList.contains('hidden')));
  await p.close();

  // 9. The row menu sits inside the settings dialog.
  p = await newPage();
  await p.goto('/#settings/trackers');
  await p.waitForTimeout(2500);
  await p.locator('#settings-tracker-list .row-menu-btn').first().click();
  check('row menu is inside the dialog', await p.evaluate(() => !!document.querySelector('#settings-modal .row-menu'))
    && await p.locator('.row-menu').isVisible());
  await p.keyboard.press('Escape');
  await p.close();

  check('no page errors', errors.length === 0, errors.join(' | '));
}).finally(() => console.log(results.join('\n')));

if (results.some((r) => r.startsWith('FAIL'))) process.exit(1);
