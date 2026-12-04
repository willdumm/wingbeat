// The presence module's event kinds (PresenceEventKind in PresenceEngine.swift) are the ones the
// server accepts (PRESENCE_EVENT_KINDS): the Swift isn't compiled or run here, and an upload
// with a kind the server doesn't know is refused.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { importCore } from './core.mjs';

test("the Swift module's event kinds are the server's", async () => {
  const { PRESENCE_EVENT_KINDS } = await importCore('api/presence-requests');
  const swift = await readFile(new URL('../apps/mobile/modules/wingbeat-presence/ios/PresenceEngine.swift', import.meta.url), 'utf8');
  const body = /enum PresenceEventKind: String \{([^}]*)\}/.exec(swift)?.[1];
  assert.ok(body, 'PresenceEventKind not found');
  const kinds = [...body.matchAll(/case (\w+)(?: = "([^"]+)")?/g)].map(([, name, raw]) => raw ?? name);
  assert.deepEqual([...kinds].sort(), [...PRESENCE_EVENT_KINDS].sort());
});
