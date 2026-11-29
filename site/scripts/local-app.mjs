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
import { resolveNixChromium } from './nix-chromium.mjs';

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

// Fails unless the connection to baseUrl is refused: anything listening there (answering or
// not) would be checked instead of this run's server.
async function assertPortFree(baseUrl) {
  try { await fetch(baseUrl, { signal: AbortSignal.timeout(2000) }); } catch (e) { if (e.cause?.code === 'ECONNREFUSED') return; }
  throw new Error(`Something already answers at ${baseUrl} (a dev server left running?); stop it first`);
}

async function waitForServer(url, server, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (server.exitCode !== null) throw new Error(`wrangler dev exited (code ${server.exitCode}) before it was ready`);
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Dev server never became ready at ${url}`);
}

// Signals a process group, ignoring one that's already gone.
function killGroup(pid, signal) {
  try { process.kill(-pid, signal); } catch (e) { if (e.code !== 'ESRCH') throw e; }
}

// Stops the dev server's process group: SIGTERM, SIGKILL if it hasn't exited in 5 s, and
// SIGKILL to whatever's left once it has.
async function stopServer(server) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = new Promise((res) => server.once('exit', res));
  killGroup(server.pid, 'SIGTERM');
  const timer = setTimeout(() => killGroup(server.pid, 'SIGKILL'), 5000);
  await exited;
  clearTimeout(timer);
  // The leader (nix) exiting doesn't mean workerd has; take the rest of the group with it.
  killGroup(server.pid, 'SIGKILL');
}

/**
 * Runs `fn(context)` with a signed-in browser context (baseURL set, `contextOptions` added) on
 * a fresh local app at `port`, then stops the server and deletes its database, also on a throw
 * or Ctrl-C (the server runs in its own process group, which the terminal's SIGINT doesn't reach).
 */
export async function withLocalApp({ port, contextOptions = {} }, fn) {
  const baseUrl = `http://localhost:${port}`;
  const persistDir = mkdtempSync(path.join(tmpdir(), 'local-app-d1-'));
  let devServer;
  let browser;
  const onSignal = (signal) => {
    if (devServer) killGroup(devServer.pid, 'SIGKILL');
    rmSync(persistDir, { recursive: true, force: true });
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    console.log('Applying migrations + fixture seed to an ephemeral local D1...');
    for (const file of readdirSync(path.join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
      wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', persistDir, '--file', path.join('migrations', file)]);
    }
    wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', persistDir, '--file', 'site/scripts/doc-shots-seed.sql']);

    await assertPortFree(baseUrl);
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
    await waitForServer(`${baseUrl}/login`, devServer);

    browser = await chromium.launch({ executablePath: resolveNixChromium() });
    const context = await browser.newContext({ baseURL: baseUrl, ...contextOptions });
    await context.request.post(`/join/${SEED_TOKEN}`);
    return await fn(context);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await browser?.close();
    if (devServer) await stopServer(devServer);
    rmSync(persistDir, { recursive: true, force: true });
  }
}
