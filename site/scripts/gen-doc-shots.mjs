#!/usr/bin/env node
// Generates docs screenshots from the real dashboard UI. See docs/doc-screenshots-plan.md.
//
// Boots the app with local-app.mjs (a throwaway D1 with the fixture seed, signed in as its
// admin), then drives Playwright through each manifest entry.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { manifest } from './doc-shots.manifest.mjs';
import { withLocalApp } from './local-app.mjs';
import { ROOT } from './nix-chromium.mjs';

const PORT = 8799;

async function captureOne(context, entry) {
  const page = await context.newPage();
  if (entry.viewport) await page.setViewportSize(entry.viewport);
  await page.addInitScript((theme) => localStorage.setItem('ft_theme', theme), entry.theme ?? 'light');
  await page.goto(entry.route);

  for (const setupSlug of entry.setup ?? []) {
    await page.locator(`[data-doc-shot="${setupSlug}"]`).click();
  }

  const target = page.locator(`[data-doc-shot="${entry.slug}"]`);
  // No custom timeout catch here: an unmatched tag should fail the whole run loudly —
  // that's the drift detector for a UI change that orphaned a doc image (see plan doc).
  await target.waitFor({ state: 'attached', timeout: 10000 });

  await target.evaluate((el) => {
    const closed = el.matches('details:not([open])') ? el : el.querySelector('details:not([open])');
    closed?.querySelector('summary')?.click();
  });
  await page.waitForTimeout(150);

  const outPath = path.join(ROOT, 'site/static/img/generated', `${entry.output}.png`);
  mkdirSync(path.dirname(outPath), { recursive: true });
  // deviceScaleFactor: 2 on the context captures at full 2x pixel density for retina
  // sharpness. Left at native pixel size on disk (not downsampled) — site/assets/_custom.scss
  // displays generated screenshots at zoom: 0.5 so they render at the correct CSS size
  // without a lossy resize softening them.
  await (await target.elementHandle()).screenshot({ path: outPath });
  console.log(`  ${entry.slug} -> ${path.relative(ROOT, outPath)}`);

  await page.close();
}

async function main() {
  // deviceScaleFactor 2: see captureOne.
  await withLocalApp({ port: PORT, contextOptions: { deviceScaleFactor: 2 } }, async (context) => {
    console.log(`Capturing ${manifest.length} screenshot(s)...`);
    for (const entry of manifest) await captureOne(context, entry);
  });
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
