// Publishes the C&C Notes lexicons as com.atproto.lexicon.schema records on
// the Coffee & Code lexicon authority account. OAuth authorization servers
// resolve lexicon permissions from those published records, so run this after
// changing anything under lexicons/ before expecting new sign-ins to succeed.
//
// Usage:
//   LEXICON_PUBLISH_HANDLE=example.coffeencode.cc LEXICON_PUBLISH_PASSWORD=xxxx node scripts/publish-lexicons.mjs
//
// The password is an app password of the account that owns the authority DID.
// Only missing or drifted records are written; up-to-date schemas are skipped.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const AUTHORITY_DID = 'did:plc:z7hzwpuv5ytin56wecfxa4mx';
const PDS = process.env.LEXICON_PUBLISH_PDS || 'https://account.coffeencode.cc';
const handle = process.env.LEXICON_PUBLISH_HANDLE;
const password = process.env.LEXICON_PUBLISH_PASSWORD;

if (!handle || !password) {
  console.error('Set LEXICON_PUBLISH_HANDLE and LEXICON_PUBLISH_PASSWORD (an app password of the lexicon authority account).');
  process.exit(1);
}

function* lexiconFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* lexiconFiles(path);
    else if (name.endsWith('.json')) yield path;
  }
}

async function xrpc(endpoint, body, accessJwt) {
  const response = await fetch(`${PDS}/xrpc/${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessJwt ? { Authorization: `Bearer ${accessJwt}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = [payload.error, payload.message].filter(Boolean).join(': ');
    throw new Error(`${endpoint} failed (${response.status}): ${detail || response.statusText}`);
  }
  return payload;
}

const session = await xrpc('com.atproto.server.createSession', { identifier: handle, password });
if (session.did !== AUTHORITY_DID) {
  console.error(`Signed in as ${session.did}, but the lexicon authority for coffeencode.cc is ${AUTHORITY_DID}.`);
  process.exit(1);
}
const accessJwt = session.accessJwt;
console.log(`Signed in as ${session.did}`);

let published = 0;
let skipped = 0;
let failed = 0;
for (const path of lexiconFiles(new URL('../lexicons/', import.meta.url).pathname)) {
  const lexicon = JSON.parse(readFileSync(path, 'utf8'));
  const nsid = lexicon.id;
  if (!nsid) {
    console.error(`✗ ${path}: missing id`);
    failed += 1;
    continue;
  }
  try {
    const existing = await fetch(
      `${PDS}/xrpc/com.atproto.repo.getRecord?${new URLSearchParams({
        repo: AUTHORITY_DID,
        collection: 'com.atproto.lexicon.schema',
        rkey: nsid,
      })}`,
      { headers: { Authorization: `Bearer ${accessJwt}` } },
    ).then((response) => (response.ok ? response.json() : undefined)).catch(() => undefined);
    const stable = (value) => JSON.stringify(value, (key, val) => (
      val && typeof val === 'object' && !Array.isArray(val)
        ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
        : val
    ));
    const publishedDefs = existing?.value?.defs && stable(existing.value.defs);
    const localDefs = stable(lexicon.defs);
    if (existing && publishedDefs === localDefs) {
      skipped += 1;
      continue;
    }
    const record = { ...lexicon, $type: 'com.atproto.lexicon.schema' };
    await xrpc('com.atproto.repo.putRecord', {
      repo: AUTHORITY_DID,
      collection: 'com.atproto.lexicon.schema',
      rkey: nsid,
      record,
    }, accessJwt);
    console.log(`✓ ${nsid} ${existing ? 'updated' : 'published'}`);
    published += 1;
  } catch (error) {
    console.error(`✗ ${nsid}: ${error instanceof Error ? error.message : error}`);
    failed += 1;
  }
}
console.log(`\n${published} published/updated, ${skipped} already current, ${failed} failed.`);
if (failed) process.exit(1);
