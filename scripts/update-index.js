#!/usr/bin/env node
// Regenerate data/settings-index.json from the official settings reference.
// Usage: node scripts/update-index.js [path-to-settings-reference.md]
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseReference } from '../src/reference.js';
import { REFERENCE_URL } from '../src/sources.js';

const arg = process.argv[2];
const text = arg ? fs.readFileSync(arg, 'utf8') : await (await fetch(REFERENCE_URL)).text();
const keys = parseReference(text);
const out = fileURLToPath(new URL('../data/settings-index.json', import.meta.url));
fs.writeFileSync(
  out,
  `${JSON.stringify({ source: REFERENCE_URL, generated: new Date().toISOString().slice(0, 10), keys }, null, 1)}\n`
);
console.log(`wrote ${Object.keys(keys).length} keys to ${out}`);
