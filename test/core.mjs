// Imports a @wingbeat/core module's TypeScript directly, for tests of core itself: esbuild
// bundles it in memory (node can't import .ts) and the result is imported as a data URL.
// The browser bundle the pages ship is tested through test/harness.mjs instead.
//
//   const time = await importCore('time');   // packages/core/src/time.ts
//
// Several names are bundled together, so their modules share one copy of what they import
// (an error class a test constructs for another module's instanceof, say).

import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function importCore(name) {
  const src = path.join(ROOT, 'packages/core/src');
  const entry = Array.isArray(name)
    ? { stdin: { contents: name.map((n) => `export * from './${n}';`).join('\n'), resolveDir: src, loader: 'ts' } }
    : { entryPoints: [path.join(src, name + '.ts')] };
  const bundle = await build({
    ...entry,
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    logLevel: 'warning',
  });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}

/** The operator timezone the tests run in. */
export const TZ = 'America/Anchorage';

/** A deep copy (JSON round trip), for deepStrictEqual against a literal. */
export function plain(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}
