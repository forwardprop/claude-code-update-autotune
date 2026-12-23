import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, run } from './helpers.js';
import { runCheck } from '../src/core.js';
import { runHook } from '../src/hook.js';
import { loadState, saveState, saveConfig, loadPending } from '../src/state.js';
import { CHANGELOG_URL } from '../src/sources.js';

const HOUR = 60 * 60 * 1000;

const OLD = `# Changelog

## 3.0.1

- Fixed a typo

## 3.0.0

- Fixed another typo
`;
const NEW = OLD.replace('# Changelog\n', `# Changelog

## 3.0.2

- Added \`brandNew\` setting: shows something new
- Removed the \`oldBanner\` setting: files that still hold it load as before
`);

// A settings reference big enough (50+ keys) to be used instead of the snapshot.
function reference(...extra) {
  const keys = [...Array.from({ length: 60 }, (_, i) => `filler${i}`), 'oldBanner', ...extra];
  return keys.map((k) => `| [\`${k}\`](#${k}) | text | Interface and terminal | Any file |`).join('\n');
}

// Put downloaded copies in cc-tune's cache, `ageMs` old.
function cache(sb, { changelog, ref }, ageMs) {
  const dir = path.join(sb.env.CC_TUNE_HOME, 'cache');
  fs.mkdirSync(dir, { recursive: true });
  const when = new Date(Date.now() - ageMs);
  for (const [name, text] of [['changelog', changelog], ['settings-reference', ref]]) {
    const file = path.join(dir, `${name}.md`);
    fs.writeFileSync(file, text);
    fs.utimesSync(file, when, when);
  }
}

// A stand-in for the network that serves these texts and counts downloads.
function network({ changelog, ref }) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const text = url === CHANGELOG_URL ? changelog : ref;
    if (text === null) throw new Error('offline');
    return { ok: true, status: 200, text: async () => text };
  };
  return { fetchImpl, calls };
}

test('a cached changelog that is older than the installed version is downloaded again', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  cache(sb, { changelog: OLD, ref: reference() }, 10 * HOUR);
  const net = network({ changelog: NEW, ref: reference('brandNew') });
  const { pending } = await runCheck({ env: sb.env, projectDir: sb.project, to: '3.0.2', fetchImpl: net.fetchImpl });
  assert.deepEqual(pending.releases, ['3.0.2']);
  assert.ok(pending.suggestions.some((s) => s.kind === 'change' && s.key === 'oldBanner'));
  assert.ok(pending.suggestions.some((s) => s.kind === 'new' && s.key === 'brandNew'), 'the settings reference is refreshed with it');
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.2');
});

test('a cached changelog that has the installed version is used as is', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  cache(sb, { changelog: NEW, ref: reference('brandNew') }, 10 * HOUR);
  const net = network({ changelog: NEW, ref: reference('brandNew') });
  await runCheck({ env: sb.env, projectDir: sb.project, to: '3.0.2', fetchImpl: net.fetchImpl });
  assert.deepEqual(net.calls, []);
});

test('a version the changelog does not have yet is not marked as seen, and is read later', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  const opts = { env: sb.env, projectDir: sb.project, to: '3.0.2' };
  const early = await runCheck({ ...opts, fetchImpl: network({ changelog: OLD, ref: reference() }).fetchImpl });
  assert.deepEqual(early.pending.releases, []);
  assert.equal(early.pending.missing, '3.0.2');
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.1');

  const later = await runCheck({ ...opts, fetchImpl: network({ changelog: NEW, ref: reference('brandNew') }).fetchImpl });
  assert.equal(later.upToDate, false);
  assert.deepEqual(later.pending.releases, ['3.0.2']);
  assert.equal(later.pending.missing, null);
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.2');
});

test('offline with an old copy: the new version waits instead of being skipped', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  cache(sb, { changelog: OLD, ref: reference() }, HOUR);
  const { pending } = await runCheck({ env: sb.env, projectDir: sb.project, to: '3.0.2', fetchImpl: network({ changelog: null, ref: null }).fetchImpl });
  assert.equal(pending.missing, '3.0.2');
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.1');
});

test('on a first run, releases after the newest one in the changelog are still read later', async () => {
  const sb = sandbox({ oldBanner: true });
  const opts = { env: sb.env, projectDir: sb.project, to: '3.0.2' };
  await runCheck({ ...opts, fetchImpl: network({ changelog: OLD, ref: reference() }).fetchImpl });
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.1');
  const later = await runCheck({ ...opts, fetchImpl: network({ changelog: NEW, ref: reference() }).fetchImpl });
  assert.deepEqual(later.pending.releases, ['3.0.2']);
});

test('check says the changelog is behind instead of "nothing touches your settings"', async () => {
  const sb = sandbox({});
  const file = path.join(sb.root, 'old.md');
  fs.writeFileSync(file, OLD);
  const r = await run(sb, ['check', '--to', '3.0.2', '--since', '3.0.1', '--changelog', file]);
  assert.match(r.stdout, /changelog has no entry for 3\.0\.2 yet/);
  assert.doesNotMatch(r.stdout, /Nothing in these release notes/);
});

test('hook: while the changelog is behind it stays quiet, looks again after an hour, then reports', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  const env = { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' };
  const now = Date.now();
  const behind = network({ changelog: OLD, ref: reference() });
  assert.equal(await runHook({ env, now, fetchImpl: behind.fetchImpl }), null);
  const downloads = behind.calls.length;
  assert.equal(await runHook({ env, now: now + 60000, fetchImpl: behind.fetchImpl }), null);
  assert.equal(behind.calls.length, downloads, 'no download at every session start');
  const m = await runHook({ env, now: now + 2 * HOUR, fetchImpl: network({ changelog: NEW, ref: reference() }).fetchImpl });
  assert.match(m, /Claude Code 3\.0\.2: 1 change to review/);
});

test('hook with ai on: a background check that found no entry yet is started again later', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.1' }, sb.env);
  saveConfig({ autoApply: 'off', ai: true }, sb.env);
  const env = { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' };
  const started = [];
  const spawnBackground = (args) => started.push(args);
  const now = Date.now();
  await runHook({ env, now, spawnBackground });
  assert.equal(started.length, 1);
  // What that background run does while the changelog is behind.
  await runCheck({ env, projectDir: sb.project, to: '3.0.2', since: '3.0.1', ai: true, fetchImpl: network({ changelog: OLD, ref: reference() }).fetchImpl });
  await runHook({ env, now: now + 60000, spawnBackground });
  assert.equal(started.length, 1);
  await runHook({ env, now: now + 2 * HOUR, spawnBackground });
  assert.equal(started.length, 2);
  assert.deepEqual(started[1].slice(started[1].indexOf('--since'), started[1].indexOf('--since') + 2), ['--since', '3.0.1']);
});

// The real 2.1.354 notes.
const MODELS = `# Changelog

## 2.1.355

- Bug fixes and reliability improvements

## 2.1.354

- Added Claude Opus 5.6 (\`claude-opus-5-6\`), now the default Opus model on most plans and providers — 1M context, $4/$20 per Mtok
- Added Claude Sonnet 5.6 (\`claude-sonnet-5-6\`), now the default Sonnet model on most plans and providers — 1M context, $2/$10 per Mtok
- Added fast mode for Opus 5.6 on Google Cloud's Agent Platform (Vertex) and Claude Models on Google Cloud (Anthropic managed)

## 2.1.353

- Fixed a typo
`;

async function pins(settings, { since = '2.1.353', to = '2.1.355' } = {}) {
  const sb = sandbox(settings);
  const file = path.join(sb.root, 'models.md');
  fs.writeFileSync(file, MODELS);
  await run(sb, ['check', '--to', to, '--since', since, '--changelog', file]);
  return loadPending(sb.env).suggestions.filter((s) => s.pinned);
}

test('a settings file pinned to an older model is told about the new one', async () => {
  const [n, ...rest] = await pins({ model: 'claude-opus-5-5' });
  assert.equal(rest.length, 0);
  assert.equal(n.kind, 'notice');
  assert.equal(n.key, 'model');
  assert.equal(n.scope, 'user');
  assert.equal(n.change, undefined, 'cc-tune never picks a model for you');
  assert.match(n.reason, /claude-opus-5-5/);
  assert.match(n.reason, /claude-opus-5-6/);
  assert.match(n.source.entry, /^Added Claude Opus 5\.6/);
});

test('pins are found with provider prefixes, dates and suffixes, and in env', async () => {
  for (const id of ['claude-opus-5-5[1m]', 'eu.anthropic.claude-opus-5-5', 'claude-opus-4-1-20250805', 'claude-opus-4-20250514', 'claude-opus-4-5@20251101', 'claude-3-opus-20240229']) {
    assert.equal((await pins({ model: id })).length, 1, id);
  }
  const env = await pins({ env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5-5', ANTHROPIC_MODEL: 'claude-sonnet-5-5', OTHER: 'claude-opus-5-5' } });
  assert.deepEqual(env.map((s) => s.key).sort(), ['env.ANTHROPIC_DEFAULT_OPUS_MODEL', 'env.ANTHROPIC_MODEL']);
});

test('no pin notice for aliases, the same or a newer model, another family, or a chosen fallback', async () => {
  for (const s of [
    { model: 'opus' },
    { model: 'opus[1m]' },
    { model: 'claude-opus-5-6' },
    { model: 'claude-opus-6' },
    { model: 'claude-haiku-5-5' },
    { model: 'my-gateway-model' },
    { model: 5 },
    { model: 'opus', fallbackModel: ['claude-opus-5-5'] },
    {},
  ]) assert.deepEqual(await pins(s), [], JSON.stringify(s));
});

test('a pin is noticed on a first run too, but not before the release that adds the model', async () => {
  assert.equal((await pins({ model: 'claude-opus-5-5' }, { since: 'none' })).length, 1);
  assert.equal((await pins({ model: 'claude-opus-5-5' }, { since: 'none', to: '2.1.353' })).length, 0);
  assert.equal((await pins({ model: 'claude-opus-5-5' }, { since: '2.1.354' })).length, 0, 'already told');
});
