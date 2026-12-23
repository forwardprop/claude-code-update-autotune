#!/usr/bin/env node
// Refresh data/settings-index.json from the official settings reference.
// Usage: node scripts/update-index.js [settings-reference.md] [--summary <file>] [--force]
//
// Writes only when a setting was added, removed or changed. A list that looks
// damaged is refused and the old file stays (exit 1); --force writes it anyway,
// for a real change that big after you have looked at it.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseReference } from '../src/reference.js';
import { REFERENCE_URL } from '../src/sources.js';
import { problems, diff, describe } from './settings-list.js';

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: { summary: { type: 'string' }, force: { type: 'boolean' }, out: { type: 'string' } },
});
const out = opts.out ?? fileURLToPath(new URL('../data/settings-index.json', import.meta.url));

async function download(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i >= tries) throw new Error(`could not download ${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, i * 5000));
    }
  }
}

async function main() {
  const text = positionals[0] ? fs.readFileSync(positionals[0], 'utf8') : await download(REFERENCE_URL);
  const before = JSON.parse(fs.readFileSync(out, 'utf8')).keys;
  const after = parseReference(text);

  const bad = problems(before, after);
  if (bad.length && !opts.force) {
    throw new Error(`the downloaded settings list looks wrong, so the old one stays: ${bad.join('; ')}`);
  }
  const changes = diff(before, after);
  const summary = describe(changes);
  if (opts.summary) fs.writeFileSync(opts.summary, summary);
  if (!summary) {
    console.log(`no change: ${Object.keys(after).length} settings`);
    return;
  }
  const json = JSON.stringify({ source: REFERENCE_URL, generated: new Date().toISOString().slice(0, 10), keys: after }, null, 1);
  fs.writeFileSync(out, `${json}\n`);
  console.log(`wrote ${Object.keys(after).length} settings\n${summary}`);
}

main().catch((err) => {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${err.message}` : err.message);
  process.exitCode = 1;
});
