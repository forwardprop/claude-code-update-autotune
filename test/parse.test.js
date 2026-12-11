import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChangelog, selectRange, backtickTokens } from '../src/changelog.js';
import { allowedScopes, notEditable, refInfo } from '../src/reference.js';
import { compareVersions, parseVersionOutput } from '../src/version.js';
import { ref, releases } from './helpers.js';

test('changelog: releases, entries and continuation lines', () => {
  const r = releases();
  assert.deepEqual(r.map((x) => x.version), ['3.0.2', '3.0.1', '3.0.0']);
  assert.equal(r[0].entries.length, 6);
  assert.equal(r[1].entries[1], 'Added `fancyDiffs`, a setting that colors diffs with a second line that continues the entry');
});

test('changelog: range is exclusive of from and inclusive of to', () => {
  const r = releases();
  assert.deepEqual(selectRange(r, { from: '3.0.0', to: '3.0.2' }).map((x) => x.version), ['3.0.2', '3.0.1']);
  assert.deepEqual(selectRange(r, { from: null, to: '3.0.1' }).map((x) => x.version), ['3.0.1']);
  assert.deepEqual(selectRange(r, { from: '3.0.2', to: '3.0.2' }), []);
});

test('changelog: backtick tokens', () => {
  assert.deepEqual(backtickTokens('a `x` and `y.z` and `x`'), ['x', 'y.z']);
});

test('reference: index, types and scopes', () => {
  const k = ref();
  assert.equal(k.quietMode.type, 'boolean');
  assert.equal(k.maxWidth.type, 'number');
  assert.equal(k['permissions.allow'].type, 'array');
  assert.deepEqual(allowedScopes(k.fancyDiffs), ['user']);
  assert.deepEqual(allowedScopes(k.model), ['user', 'project', 'local']);
  assert.equal(notEditable(k.adminOnly), true);
  assert.equal(notEditable(k.autoConnectIde), true);
  assert.equal(refInfo(k, 'toString'), undefined);
});

test('versions', () => {
  assert.equal(compareVersions('2.1.10', '2.1.9'), 1);
  assert.equal(compareVersions('2.1.9', '2.1.9'), 0);
  assert.equal(compareVersions('2.0.99', '2.1.0'), -1);
  assert.equal(parseVersionOutput('2.1.345 (Claude Code)'), '2.1.345');
});
