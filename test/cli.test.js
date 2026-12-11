import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sandbox, run, SRC } from './helpers.js';
import { runHook } from '../src/hook.js';
import { loadState, saveState, saveConfig, loadPending } from '../src/state.js';

test('check reports, apply asks once, undo puts it back', async () => {
  const sb = sandbox({ oldBanner: true, maxWidth: 80 });
  const before = fs.readFileSync(sb.userFile, 'utf8');
  const c = await run(sb, ['check', '--to', '3.0.2', '--since', '3.0.0', ...SRC]);
  assert.match(c.stdout, /Claude Code 3\.0\.0 → 3\.0\.2/);
  assert.match(c.stdout, /- oldBanner: true/);
  assert.match(c.stdout, /Removed the `oldBanner` setting/);
  assert.match(c.stdout, /quietMode/);

  const no = await run(sb, ['apply'], { answers: ['n'] });
  assert.match(no.stdout, /Nothing was changed/);
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), before);

  const yes = await run(sb, ['apply'], { answers: ['y'] });
  assert.match(yes.stdout, /Applied 1 change/);
  assert.equal(yes.asked.length, 1);
  assert.equal('oldBanner' in sb.readUser(), false);

  const u = await run(sb, ['undo']);
  assert.equal(u.code, 0);
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), before);
});

test('check remembers the version and says when nothing is new', async () => {
  const sb = sandbox({});
  await run(sb, ['check', '--to', '3.0.2', ...SRC]);
  assert.equal(loadState(sb.env).lastSeenVersion, '3.0.2');
  const again = await run(sb, ['check', '--to', '3.0.2', ...SRC]);
  assert.match(again.stdout, /nothing new since the last check/);
});

test('check detects the installed version through `claude --version`', async () => {
  const sb = sandbox({});
  const r = await run(sb, ['check', ...SRC], { extraEnv: { FAKE_CLAUDE_VERSION: '3.0.1' } });
  assert.match(r.stdout, /Claude Code 3\.0\.1/);
});

function aiReply(proposals) {
  return async () => JSON.stringify({ type: 'result', result: `Here you go:\n${JSON.stringify(proposals)}` });
}

test('--ai: verified proposals are kept, invented ones dropped', async () => {
  const sb = sandbox({ permissions: { allow: ['Bash(ls)'] } });
  const runAi = aiReply([
    { op: 'set', key: 'quietMode', value: true, version: '3.0.2', quote: 'Added `quietMode` setting: hides the startup banner', reason: 'Less noise.' },
    { op: 'set', key: 'turboMode', value: true, version: '3.0.2', quote: 'Added `quietMode` setting', reason: 'made up' },
    { op: 'set', key: 'permissions.blockNetwork', value: true, version: '3.0.2', quote: 'Added `permissions.blockNetwork`: refuses web requests', reason: 'Safer.' },
  ]);
  const c = await run(sb, ['check', '--ai', '--to', '3.0.2', '--since', '3.0.0', ...SRC], { runAi });
  assert.match(c.stdout, /\+ quietMode: true/);
  assert.match(c.stdout, /1 AI suggestion\(s\) dropped/);
  const p = loadPending(sb.env);
  assert.equal(p.rejected[0].proposal.key, 'turboMode');

  // safe one with one y; the sensitive one needs a typed "yes", and "y" is not enough
  const a = await run(sb, ['apply'], { answers: ['y', 'y'] });
  assert.equal(sb.readUser().quietMode, true);
  assert.equal(sb.readUser().permissions.blockNetwork, undefined);
  assert.match(a.asked[1], /Type "yes"/);
});

test('--yes never applies security-sensitive changes', async () => {
  const sb = sandbox({});
  const runAi = aiReply([
    { op: 'set', key: 'quietMode', value: true, version: '3.0.2', quote: 'Added `quietMode` setting: hides the startup banner' },
    { op: 'set', key: 'permissions.blockNetwork', value: true, version: '3.0.2', quote: 'Added `permissions.blockNetwork`: refuses web requests' },
  ]);
  await run(sb, ['check', '--ai', '--to', '3.0.2', '--since', '3.0.0', ...SRC], { runAi });
  const a = await run(sb, ['apply', '--yes']);
  assert.equal(a.asked.length, 0);
  assert.equal(sb.readUser().quietMode, true);
  assert.equal(sb.readUser().permissions, undefined);
  assert.match(a.stdout, /1 security-sensitive change\(s\) not applied/);

  const b = await run(sb, ['apply'], { answers: ['yes'] });
  assert.equal(sb.readUser().permissions.blockNetwork, true);
  assert.match(b.stdout, /Applied 1 change/);
});

test('apply skips a change when the file moved on since the check', async () => {
  const sb = sandbox({ oldBanner: true });
  await run(sb, ['check', '--to', '3.0.2', '--since', '3.0.0', ...SRC]);
  fs.writeFileSync(sb.userFile, JSON.stringify({ oldBanner: false }));
  const a = await run(sb, ['apply', '--yes']);
  assert.match(a.stdout, /the file changed since the check/);
  assert.equal(sb.readUser().oldBanner, false);
});

test('apply refuses to touch a settings file that is not valid JSON', async () => {
  const sb = sandbox('{ not json');
  await assert.rejects(run(sb, ['check', '--to', '3.0.2', ...SRC]), /not valid JSON/);
});

test('install-hook needs a typed yes, and can be undone', async () => {
  const sb = sandbox({ model: 'opus' });
  const no = await run(sb, ['install-hook', '--command', 'cc-tune hook'], { answers: ['y'] });
  assert.equal(no.code, 1);
  assert.equal(sb.readUser().hooks, undefined);
  assert.match(no.stdout, /asked for with: cc-tune install-hook/);
  assert.doesNotMatch(no.stdout, /changelog -/);
  await run(sb, ['install-hook', '--command', 'cc-tune hook'], { answers: ['yes'] });
  assert.equal(sb.readUser().hooks.SessionStart[0].hooks[0].command, 'cc-tune hook');
  const again = await run(sb, ['install-hook', '--command', 'cc-tune hook']);
  assert.match(again.stdout, /already installed/);
  await run(sb, ['uninstall-hook'], { answers: ['yes'] });
  assert.deepEqual(sb.readUser().hooks.SessionStart, []);
});

test('hook: tells you about an update, reminds at most daily, stays quiet in its own claude -p', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.0' }, sb.env);
  // The hook downloads nothing in tests: point the cache at the fixtures.
  const cache = path.join(sb.env.CC_TUNE_HOME, 'cache');
  fs.mkdirSync(cache, { recursive: true });
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'CHANGELOG.md'), path.join(cache, 'changelog.md'));
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'settings-reference.md'), path.join(cache, 'settings-reference.md'));

  const env = { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' };
  const now = Date.now();
  const m1 = await runHook({ env, now });
  assert.match(m1, /Claude Code 3\.0\.2: 1 change to review/);
  assert.match(m1, /cc-tune status to see them, cc-tune apply to apply them/);
  assert.equal(await runHook({ env, now: now + 1000 }), null);
  assert.match(await runHook({ env, now: now + 2 * 86400000 }), /still waiting/);
  assert.equal(await runHook({ env: { ...env, CC_TUNE_CHILD: '1' } }), null);
  assert.equal(sb.readUser().oldBanner, true, 'the hook alone changes nothing by default');
});

test('hook with autoApply=safe applies safe changes and says how to undo', async () => {
  const sb = sandbox({ oldBanner: true });
  saveState({ lastSeenVersion: '3.0.0' }, sb.env);
  saveConfig({ autoApply: 'safe', ai: false }, sb.env);
  const cache = path.join(sb.env.CC_TUNE_HOME, 'cache');
  fs.mkdirSync(cache, { recursive: true });
  const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
  fs.copyFileSync(path.join(fx, 'CHANGELOG.md'), path.join(cache, 'changelog.md'));
  fs.copyFileSync(path.join(fx, 'settings-reference.md'), path.join(cache, 'settings-reference.md'));
  const m = await runHook({ env: { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' } });
  assert.match(m, /applied 1 settings change.*Undo: cc-tune undo/);
  assert.equal('oldBanner' in sb.readUser(), false);
});

test('hook output is the JSON Claude Code expects', async () => {
  const sb = sandbox({});
  const r = await run(sb, ['hook'], { extraEnv: { CC_TUNE_CHILD: '1' } });
  assert.equal(r.stdout, '');
  assert.equal(r.code, 0);
});

test('config validates values', async () => {
  const sb = sandbox({});
  await run(sb, ['config', 'autoApply', 'safe']);
  const s = await run(sb, ['status']);
  assert.match(s.stdout, /autoApply: safe/);
  await assert.rejects(run(sb, ['config', 'autoApply', 'everything']), /must be one of/);
});

test('a later check keeps suggestions you have not applied yet', async () => {
  const sb = sandbox({ oldBanner: true });
  await run(sb, ['check', '--to', '3.0.1', '--since', '3.0.0', ...SRC]);
  await run(sb, ['check', '--to', '3.0.2', ...SRC]);
  const p = loadPending(sb.env);
  assert.ok(p.suggestions.some((s) => s.key === 'oldBanner' && s.kind === 'change'));
  assert.deepEqual(p.releases, ['3.0.2', '3.0.1']);
});

test('background AI check with --auto-apply-safe; the next hook run says what it did', async () => {
  const sb = sandbox({});
  saveState({ lastSeenVersion: '3.0.2' }, sb.env);
  const runAi = aiReply([
    { op: 'set', key: 'quietMode', value: true, version: '3.0.2', quote: 'Added `quietMode` setting: hides the startup banner' },
    { op: 'set', key: 'permissions.blockNetwork', value: true, version: '3.0.2', quote: 'Added `permissions.blockNetwork`: refuses web requests' },
  ]);
  await run(sb, ['check', '--ai', '--quiet', '--auto-apply-safe', '--to', '3.0.2', '--since', '3.0.1', ...SRC], { runAi });
  assert.equal(sb.readUser().quietMode, true);
  assert.equal(sb.readUser().permissions, undefined, 'sensitive changes are never auto-applied');
  const m = await runHook({ env: { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' } });
  assert.match(m, /applied 1 settings change after Claude Code 3\.0\.2\. Undo: cc-tune undo/);
  assert.match(m, /still waiting/);
});

// The hook's first run reads cached sources, and a cached settings reference
// this small is replaced by the bundled one, so make the waiting suggestions
// with check (which takes the fixture files) and let the hook remind.
test('with only new settings waiting, the hook points at status, and apply says why it has nothing', async () => {
  const sb = sandbox({});
  await run(sb, ['check', '--to', '3.0.2', '--since', '3.0.0', ...SRC]);
  const m = await runHook({ env: { ...sb.env, FAKE_CLAUDE_VERSION: '3.0.2' } });
  assert.match(m, /still waiting since Claude Code 3\.0\.2: 3 new settings\. Run cc-tune status to see them\./);
  assert.doesNotMatch(m, /cc-tune apply/);

  const apply = await run(sb, ['apply']);
  assert.match(apply.stdout, /Nothing to apply: the 3 waiting suggestions are for you to read/);
  assert.match(apply.stdout, /Run cc-tune status to see them/);

  const status = await run(sb, ['status']);
  assert.match(status.stdout, /Suggestions waiting: 3/);
  assert.match(status.stdout, /New settings to look at/);
  assert.match(status.stdout, /quietMode/);
  assert.equal(sb.readUser().quietMode, undefined, 'nothing was written');
});
