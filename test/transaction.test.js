import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { commit, undo, listTransactions, applyChange } from '../src/transaction.js';
import { sandbox } from './helpers.js';

const ORIGINAL = '{\n    "model": "opus",   "keep": [1,2]\n}\n';

test('commit then undo restores the file byte for byte', () => {
  const sb = sandbox(ORIGINAL);
  const tx = commit([{ scope: 'user', path: sb.userFile, change: { op: 'set', key: 'quietMode', value: true } }], { env: sb.env });
  assert.equal(sb.readUser().quietMode, true);
  assert.equal(listTransactions(sb.env)[0].id, tx.id);
  undo({ env: sb.env });
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), ORIGINAL);
  assert.equal(listTransactions(sb.env)[0].undone, true);
  assert.throws(() => undo({ env: sb.env }), /nothing to undo/);
});

test('undo refuses when you edited the file afterwards, unless forced', () => {
  const sb = sandbox(ORIGINAL);
  commit([{ scope: 'user', path: sb.userFile, change: { op: 'set', key: 'a', value: 1 } }], { env: sb.env });
  fs.writeFileSync(sb.userFile, '{"edited": true}\n');
  assert.throws(() => undo({ env: sb.env }), /changed after cc-tune wrote them/);
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), '{"edited": true}\n');
  undo({ env: sb.env, force: true });
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), ORIGINAL);
});

test('undo removes a file that did not exist before', () => {
  const sb = sandbox();
  const local = path.join(sb.project, '.claude', 'settings.local.json');
  commit([{ scope: 'local', path: local, change: { op: 'set', key: 'x', value: 1 } }], { env: sb.env });
  assert.ok(fs.existsSync(local));
  undo({ env: sb.env });
  assert.ok(!fs.existsSync(local));
});

test('several files in one change set are undone together', () => {
  const sb = sandbox({ a: 1 });
  const proj = path.join(sb.project, '.claude', 'settings.json');
  commit(
    [
      { scope: 'user', path: sb.userFile, change: { op: 'unset', key: 'a' } },
      { scope: 'project', path: proj, change: { op: 'set', key: 'b', value: 2 } },
    ],
    { env: sb.env }
  );
  undo({ env: sb.env });
  assert.deepEqual(sb.readUser(), { a: 1 });
  assert.ok(!fs.existsSync(proj));
});

test('applyChange: nested set, unset and list ops', () => {
  let d = applyChange({}, { op: 'set', key: 'sandbox.enabled', value: true });
  assert.deepEqual(d, { sandbox: { enabled: true } });
  d = applyChange(d, { op: 'append', key: 'permissions.allow', value: 'X' });
  d = applyChange(d, { op: 'append', key: 'permissions.allow', value: 'X' });
  assert.deepEqual(d.permissions.allow, ['X']);
  d = applyChange(d, { op: 'removeItem', key: 'permissions.allow', value: 'X' });
  assert.deepEqual(d.permissions.allow, []);
  d = applyChange(d, { op: 'unset', key: 'sandbox.enabled' });
  assert.deepEqual(d.sandbox, {});
  assert.throws(() => applyChange({ a: 1 }, { op: 'set', key: 'a.b', value: 1 }), /not an object/);
});

test('undo picks the newest change set even when several share a second', () => {
  const sb = sandbox(ORIGINAL);
  const ids = [];
  for (let i = 0; i < 10; i++) {
    ids.push(commit([{ scope: 'user', path: sb.userFile, change: { op: 'set', key: 'n', value: i } }], { env: sb.env }).id);
  }
  assert.deepEqual(listTransactions(sb.env).map((t) => t.id), [...ids].reverse());
  for (let i = 9; i >= 0; i--) assert.equal(undo({ env: sb.env }).tx.id, ids[i]);
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), ORIGINAL);
});
