// Boots the app for a browser script (gen-doc-shots.mjs, nav-check.mjs): wrangler dev --local
// against a throwaway D1 persist directory (never the real database; see
// docs/doc-screenshots-plan.md's isolation notes), with every migration and the fixture seed
// applied, and the seed's invite joined so the browser context is signed in as its admin.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NIX_FLAKE = 'path:./nix';
const SEED_TOKEN = 'doc-shots-seed-token';
// Only the DB binding name matters for a --local D1, so a checkout without its own
// wrangler.toml can run this against the template.
const WRANGLER_CONFIG = existsSync(path.join(ROOT, 'wrangler.toml')) ? 'wrangler.toml' : 'wrangler.example.toml';

function wrangler(args) {
  execFileSync('nix', ['develop', NIX_FLAKE, '--command', 'wrangler', ...args, '--config', WRANGLER_CONFIG], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// Playwright's own downloaded chromium doesn't run on NixOS (missing ELF interpreter);
// the project's nix/flake.nix vendors a NixOS-patched build instead. Resolve its path
// through the flake rather than hardcoding a /nix/store hash, since that hash changes
// whenever the flake lock is updated.
function resolveNixChromium() {
  const browsersPath = execFileSync(
    'nix',
    ['develop', NIX_FLAKE, '--command', 'sh', '-c', 'echo $PLAYWRIGHT_BROWSERS_PATH'],
    { cwd: ROOT, encoding: 'utf8' }
  ).trim();
  const dir = readdirSync(browsersPath).find((d) => /^chromium-\d+$/.test(d));
  if (!dir) throw new Error(`No chromium-* build found under ${browsersPath}`);
  return path.join(browsersPath, dir, 'chrome-linux64', 'chrome');
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Dev server never became ready at ${url}`);
}

/**
 * Runs `fn(context)` with a signed-in browser context (baseURL set, `contextOptions` added) on
 * a fresh local app at `port`, then stops the server and deletes its database, also on a throw.
 */
export async function withLocalApp({ port, contextOptions = {} }, fn) {
  const baseUrl = `http://localhost:${port}`;
  const persistDir = mkdtempSync(path.join(tmpdir(), 'local-app-d1-'));
  let devServer;
  let browser;
  try {
    console.log('Applying migrations + fixture seed to an ephemeral local D1...');
    for (const file of readdirSync(path.join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
      wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', persistDir, '--file', path.join('migrations', file)]);
    }
    wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', persistDir, '--file', 'site/scripts/doc-shots-seed.sql']);

    console.log('Starting local dev server...');
    // Its own process group, so stopping it stops wrangler's workerd too.
    devServer = spawn(
      'nix',
      [
        'develop', NIX_FLAKE, '--command', 'wrangler', 'dev',
        '--config', WRANGLER_CONFIG,
        '--port', String(port),
        '--persist-to', persistDir,
        '--var', 'CUSTOMER_ROUTING:{"localhost":"DB"}',
        '--var', 'POLLER_SECRET:local-app-secret',
      ],
      { cwd: ROOT, stdio: 'ignore', detached: true }
    );
    await waitForServer(`${baseUrl}/login`);

    browser = await chromium.launch({ executablePath: resolveNixChromium() });
    const context = await browser.newContext({ baseURL: baseUrl, ...contextOptions });
    await context.request.post(`/join/${SEED_TOKEN}`);
    return await fn(context);
  } finally {
    await browser?.close();
    if (devServer) {
      try { process.kill(-devServer.pid, 'SIGTERM'); } catch {}
    }
    rmSync(persistDir, { recursive: true, force: true });
  }
}
