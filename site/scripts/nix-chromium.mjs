// Playwright's own downloaded chromium doesn't run on NixOS (missing ELF interpreter);
// the project's nix/flake.nix vendors a NixOS-patched build instead. Resolve its path
// through the flake rather than hardcoding a /nix/store hash, since that hash changes
// whenever the flake lock is updated.

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const NIX_FLAKE = 'path:./nix';

/** The full Chromium under the flake's PLAYWRIGHT_BROWSERS_PATH. */
export function chromiumIn(browsersPath) {
  const dir = readdirSync(browsersPath).find((d) => /^chromium-\d+$/.test(d));
  if (!dir) throw new Error(`No chromium-* build found under ${browsersPath}`);
  return path.join(browsersPath, dir, 'chrome-linux64', 'chrome');
}

/** The flake's Chromium, from outside its dev shell. */
export function resolveNixChromium() {
  return chromiumIn(execFileSync(
    'nix',
    ['develop', NIX_FLAKE, '--command', 'sh', '-c', 'echo $PLAYWRIGHT_BROWSERS_PATH'],
    { cwd: ROOT, encoding: 'utf8' }
  ).trim());
}
