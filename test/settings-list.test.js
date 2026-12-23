import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bundledReference } from '../src/reference.js';
import { problems } from '../scripts/settings-list.js';

const SCRIPT = fileURLToPath(new URL('../scripts/update-index.js', import.meta.url));
const SHIPPED = fileURLToPath(new URL('../data/settings-index.json', import.meta.url));

// The docs page for a list of keys: an index table, then a section per key.
function page(keys) {
  const names = Object.keys(keys);
  const types = { string: 'string', boolean: 'Boolean', number: 'number', array: 'array', object: 'object' };
  return [
    '# All settings',
    ...names.map((k) => `| [\`${k}\`](#x) | text | ${keys[k].topic} | ${keys[k].scope} |`),
    ...names.flatMap((k) => [`### \`${k}\``, '', ...(keys[k].type ? [`* **Type**: ${types[keys[k].type]}`] : ['Removed.']), '']),
  ].join('\n');
}

// Run the script on this page against a copy of the shipped list.
function refresh(text, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-tune-list-'));
  const [src, out, summary] = ['page.md', 'index.json', 'summary.txt'].map((f) => path.join(dir, f));
  fs.writeFileSync(src, text);
  fs.copyFileSync(SHIPPED, out);
  const r = spawnSync(process.execPath, [SCRIPT, src, '--out', out, '--summary', summary, ...args], { encoding: 'utf8' });
  return {
    code: r.status,
    err: r.stderr,
    untouched: fs.readFileSync(out, 'utf8') === fs.readFileSync(SHIPPED, 'utf8'),
    keys: JSON.parse(fs.readFileSync(out, 'utf8')).keys,
    summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : null,
  };
}

const copy = () => ({ ...bundledReference() });

test('the shipped settings list passes its own checks', () => {
  assert.deepEqual(problems(bundledReference(), bundledReference()), []);
});

test('refresh: the same list leaves the file alone, date included', () => {
  const r = refresh(page(copy()));
  assert.equal(r.code, 0, r.err);
  assert.ok(r.untouched);
  assert.equal(r.summary, '');
});

test('refresh: added, removed and changed settings are written and named', () => {
  const keys = copy();
  delete keys.advisorModel;
  keys.agent = { ...keys.agent, type: 'object' };
  keys['sandbox.brandNew'] = { topic: 'Sandbox settings', scope: 'Any file', type: 'array' };
  const r = refresh(page(keys));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.summary, 'Added: sandbox.brandNew\nRemoved: advisorModel\nChanged: agent\n');
  assert.deepEqual(r.keys['sandbox.brandNew'], { topic: 'Sandbox settings', scope: 'Any file', type: 'array' });
  assert.equal('advisorModel' in r.keys, false);
});

test('refresh: an empty, cut-off or reformatted page is refused and the old list stays', () => {
  const full = page(copy());
  const rows = full.indexOf('\n### ');
  const broken = {
    empty: '',
    'an HTML error page': '<!doctype html><title>502 Bad Gateway</title>',
    'cut inside the index': full.slice(0, Math.floor(rows / 2)),
    'cut after the index (types gone)': full.slice(0, rows),
    'cut halfway through the sections': full.slice(0, Math.floor((rows + full.length) / 2)),
    'columns swapped': full.replace(/^(\| \[.*?\|.*?)\|([^|]*)\|([^|]*)\|$/gm, '$1|$3|$2|'),
    'links dropped from the index': full.replace(/\[(`[^`]+`)\]\([^)]*\)/g, '$1'),
    'an unknown scope': full.replace('| Any file |', '| Everywhere |'),
    'text in a topic': full.replace('| Model and responses |', '| <script>alert(1)</script> |'),
    'a strange name': full.replace('[`advisorModel`]', '[`a b; rm -rf`]'),
  };
  for (const [name, text] of Object.entries(broken)) {
    const r = refresh(text);
    assert.equal(r.code, 1, name);
    assert.match(r.err, /looks wrong/, name);
    assert.ok(r.untouched, name);
    assert.equal(r.summary, null, name);
  }
});

test('refresh: --force writes a big change after a person has looked', () => {
  const keys = Object.fromEntries(Object.entries(copy()).slice(0, 200));
  assert.equal(refresh(page(keys)).code, 1);
  const r = refresh(page(keys), '--force');
  assert.equal(r.code, 0, r.err);
  assert.equal(Object.keys(r.keys).length, 200);
});
