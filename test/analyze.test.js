import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, verifyProposal, introducesSetting } from '../src/analyze.js';
import { selectRange } from '../src/changelog.js';
import { ref, releases } from './helpers.js';

function files(user = {}, project = {}, local = {}) {
  return {
    user: { data: user },
    project: { data: project },
    local: { data: local },
  };
}

function ctx(user, range = { from: '3.0.0', to: '3.0.2' }) {
  return { releases: selectRange(releases(), range), ref: ref(), files: files(user), target: 'user' };
}

test('a removed setting you still have becomes a delete, cited from the changelog', () => {
  const s = analyze(ctx({ oldBanner: true }));
  const del = s.find((x) => x.kind === 'change');
  assert.deepEqual(del.change, { op: 'unset', key: 'oldBanner' });
  assert.equal(del.source.version, '3.0.1');
  assert.match(del.source.entry, /^Removed the `oldBanner` setting/);
  assert.equal(del.sensitive, false);
});

test('new settings: only real introductions, never managed-only or mere mentions', () => {
  const keys = analyze(ctx({})).filter((x) => x.kind === 'new').map((x) => x.key);
  assert.ok(keys.includes('quietMode'));
  assert.ok(keys.includes('fancyDiffs'));
  assert.ok(keys.includes('permissions.blockNetwork'));
  assert.ok(!keys.includes('maxWidth'), 'a warning about maxWidth is not a new setting');
  assert.ok(!keys.includes('adminOnly'), 'managed-only');
  assert.ok(!keys.includes('ancientSetting'), 'outside the range');
});

test('new settings are not suggested for a scope they cannot live in', () => {
  const c = ctx({});
  c.target = 'project';
  const keys = analyze(c).filter((x) => x.kind === 'new').map((x) => x.key);
  assert.ok(!keys.includes('fancyDiffs'));
});

test('notes about settings you use; plain words need the word "setting"', () => {
  const s = analyze(ctx({ maxWidth: 80, model: 'opus', sandbox: { enabled: true } }));
  const notes = s.filter((x) => x.kind === 'notice').map((x) => x.key);
  assert.ok(notes.includes('maxWidth'));
  assert.ok(notes.includes('sandbox.enabled'));
  assert.ok(!notes.includes('model'), "a hook's `model` field is not your model setting");
  const mw = s.find((x) => x.key === 'maxWidth');
  assert.equal(mw.more.length, 1, 'two notes about one key are grouped');
});

test('introducesSetting', () => {
  assert.equal(introducesSetting('Added `a.b`: does x', 'a.b'), true);
  assert.equal(introducesSetting('Added a `w` setting that caps', 'w'), true);
  assert.equal(introducesSetting('Added a diff (setting `d`)', 'd'), true);
  assert.equal(introducesSetting('Added `model` and `x` to what hooks receive', 'model'), false);
  assert.equal(introducesSetting('Added a warning when `w` is bad', 'w'), false);
  assert.equal(introducesSetting('Fixed `w` setting', 'w'), false);
});

const good = {
  op: 'set',
  key: 'quietMode',
  value: true,
  scope: 'user',
  version: '3.0.2',
  quote: 'Added `quietMode` setting: hides the startup banner',
};

test('verify: a proposal that matches the changelog and the reference passes', () => {
  const v = verifyProposal(good, ctx({}));
  assert.equal(v.ok, true);
});

test('verify: invented keys, misquotes and wrong types are rejected', () => {
  const c = ctx({});
  const cases = [
    [{ ...good, key: 'inventedKey', quote: 'Added `quietMode` setting: hides the startup' }, /does not name inventedKey/],
    [{ ...good, quote: 'Added `quietMode` setting: makes coffee' }, /not in the 3.0.2 changelog/],
    [{ ...good, version: '9.9.9' }, /not in the analyzed range/],
    [{ ...good, value: 'yes' }, /type boolean/],
    [{ ...good, quote: 'short' }, /too short/],
    [{ ...good, scope: 'project', key: 'fancyDiffs', quote: 'Added `fancyDiffs`, a setting that colors diffs' , version: '3.0.1'}, /cannot go in project/],
    [{ ...good, key: 'adminOnly', quote: 'Added `adminOnly` to managed settings' }, /cannot go in user/],
    [{ ...good, op: 'unset', key: 'oldBanner', quote: 'Removed the `oldBanner` setting', version: '3.0.1' }, /not set in user/],
    [{ ...good, op: 'launch' }, /unknown op/],
  ];
  for (const [p, re] of cases) {
    const v = verifyProposal(p, c);
    assert.equal(v.ok, false, JSON.stringify(p));
    assert.match(v.reason, re);
  }
});

test('verify: list operations check the list', () => {
  const c = ctx({ permissions: { allow: ['Bash(ls)'] } });
  c.releases = [{ version: '3.0.2', entries: ['Changed `permissions.allow` to accept Skill(name) rules'] }];
  const base = { key: 'permissions.allow', scope: 'user', version: '3.0.2', quote: 'Changed `permissions.allow` to accept' };
  assert.equal(verifyProposal({ ...base, op: 'append', value: 'Skill(x)' }, c).ok, true);
  assert.equal(verifyProposal({ ...base, op: 'append', value: 'Bash(ls)' }, c).ok, false);
  assert.equal(verifyProposal({ ...base, op: 'removeItem', value: 'Bash(ls)' }, c).ok, true);
  assert.equal(verifyProposal({ ...base, op: 'removeItem', value: 'nope' }, c).ok, false);
});
