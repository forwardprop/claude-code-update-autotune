#!/usr/bin/env node
// Check cc-tune against a real Claude Code release and the live sources it reads.
// Used by .github/workflows/claude-code-watch.yml; you can also run it yourself.
//
// Usage: node scripts/compat-check.js <version> [--report <file>]
//   <version>  the Claude Code version that should be installed (claude on PATH)
//
// Exit codes: 0 = everything works, 1 = something broke (see the report),
//             2 = not ready yet (the changelog has no entry for this version yet,
//                 or a source could not be downloaded); try again later.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseChangelog } from '../src/changelog.js';
import { parseReference, bundledReference } from '../src/reference.js';
import { CHANGELOG_URL, REFERENCE_URL } from '../src/sources.js';
import { compareVersions, detectClaudeVersion } from '../src/version.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'cc-tune.js');
const NPM_PACKAGE_URL = 'https://registry.npmjs.org/@anthropic-ai/claude-code';
const DAY = 24 * 60 * 60 * 1000;

const args = process.argv.slice(2);
const version = args[0];
const reportIdx = args.indexOf('--report');
const reportFile = reportIdx >= 0 ? args[reportIdx + 1] : null;
if (!version || !/^\d+\.\d+\.\d+/.test(version)) {
  console.error('usage: node scripts/compat-check.js <version> [--report <file>]');
  process.exit(64);
}

const results = []; // { name, status: 'pass' | 'fail' | 'wait' | 'note', detail }
const add = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? `: ${detail}` : ''}`);
};

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'cc-tune-compat-check' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// A throwaway home so nothing real is read or written.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-tune-compat-'));
const env = {
  ...process.env,
  CLAUDE_CONFIG_DIR: path.join(sandbox, 'claude'),
  CC_TUNE_HOME: path.join(sandbox, 'home'),
  CC_TUNE_DEMO_DIR: path.join(sandbox, 'demo'),
  NO_COLOR: '1',
};
delete env.CC_TUNE_CHILD;
delete env.CC_TUNE_CLAUDE_CMD;
const project = path.join(sandbox, 'project');
fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
fs.mkdirSync(project, { recursive: true });
fs.writeFileSync(
  path.join(env.CLAUDE_CONFIG_DIR, 'settings.json'),
  `${JSON.stringify({ model: 'sonnet', cleanupPeriodDays: 30, permissions: { allow: ['Bash(npm test)'] } }, null, 2)}\n`
);

function cli(argv) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { cwd: project, env, encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: r.stdout || '', err: (r.stderr || '') + (r.error ? String(r.error) : '') };
}
const tail = (s) => s.trim().split('\n').slice(-5).join(' / ').slice(0, 400);

async function main() {
  // 1. Can cc-tune read the installed Claude Code's version?
  const raw = spawnSync('claude', ['--version'], { encoding: 'utf8', timeout: 30000, shell: process.platform === 'win32' });
  const detected = detectClaudeVersion(env);
  if (detected === version) add('claude --version', 'pass', `cc-tune reads ${detected}`);
  else add('claude --version', 'fail', `expected ${version}, cc-tune read ${detected ?? 'nothing'} (raw output: ${JSON.stringify((raw.stdout || raw.stderr || '').trim().slice(0, 200))})`);

  // 2. Does the live changelog still parse, and does it have this release yet?
  let releases = [];
  try {
    releases = parseChangelog(await fetchText(CHANGELOG_URL));
  } catch (err) {
    add('changelog download', 'wait', err.message);
    return;
  }
  if (releases.length < 20) {
    add('changelog format', 'fail', `only ${releases.length} releases parsed from ${CHANGELOG_URL}; the heading format may have changed`);
  } else {
    add('changelog format', 'pass', `${releases.length} releases parsed`);
  }
  const entry = releases.find((r) => r.version === version);
  let since = null;
  if (entry) {
    add('changelog entry', 'pass', `${version} has ${entry.entries.length} note(s)`);
    since = releases.find((r) => compareVersions(r.version, version) < 0)?.version ?? null;
  } else {
    const newest = releases[0]?.version;
    let ageMs = 0;
    try {
      const meta = JSON.parse(await fetchText(NPM_PACKAGE_URL));
      ageMs = Date.now() - Date.parse(meta.time?.[version]);
    } catch {
      ageMs = 0;
    }
    if (newest && compareVersions(newest, version) > 0) {
      add('changelog entry', 'note', `the changelog skips ${version} (newest is ${newest})`);
    } else if (ageMs > DAY) {
      add('changelog entry', 'note', `${version} was published over a day ago and the changelog still has no entry for it`);
    } else {
      add('changelog entry', 'wait', `no entry for ${version} yet (newest is ${newest ?? 'none'}); it usually lands shortly after the release`);
      return;
    }
  }

  // 3. Does the live settings reference still parse? cc-tune falls back to its
  //    bundled snapshot below 50 keys, which would silently hide new settings.
  try {
    const live = parseReference(await fetchText(REFERENCE_URL));
    const liveKeys = Object.keys(live);
    const bundled = Object.keys(bundledReference());
    const added = liveKeys.filter((k) => !bundled.includes(k));
    if (liveKeys.length < 50) {
      add('settings reference', 'fail', `only ${liveKeys.length} keys parsed from ${REFERENCE_URL}; cc-tune would fall back to its bundled snapshot`);
    } else {
      add('settings reference', 'pass', `${liveKeys.length} keys parsed`);
    }
    if (added.length) {
      add('bundled snapshot', 'note', `${added.length} key(s) in the live reference are not in data/settings-index.json (${added.slice(0, 8).join(', ')}${added.length > 8 ? ', ...' : ''}); run npm run update-index`);
    }
  } catch (err) {
    add('settings reference download', 'wait', err.message);
    return;
  }

  // 4. The commands a user runs, end to end, against the real claude and live sources.
  const check = cli(['check', ...(since ? ['--since', since] : ['--since', 'none']), '--json']);
  let pending = null;
  try {
    pending = JSON.parse(check.out);
  } catch {
    pending = null;
  }
  if (check.code === 0 && pending && pending.to === version) {
    add('cc-tune check', 'pass', `${pending.releases.length} release(s) read, ${pending.suggestions.length} suggestion(s)`);
  } else {
    add('cc-tune check', 'fail', `exit ${check.code}; ${tail(check.err || check.out)}`);
  }
  for (const [name, argv] of [
    ['cc-tune status', ['status']],
    ['cc-tune audit', ['audit']],
    ['cc-tune demo', ['demo']],
    ['cc-tune --demo check', ['--demo', 'check']],
    ['cc-tune --demo apply --yes', ['--demo', 'apply', '--yes']],
    ['cc-tune --demo undo', ['--demo', 'undo']],
  ]) {
    const r = cli(argv);
    if (r.code === 0) add(name, 'pass');
    else add(name, 'fail', `exit ${r.code}; ${tail(r.err || r.out)}`);
  }
}

try {
  await main();
} catch (err) {
  add('compat check', 'fail', `crashed: ${err.message}`);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}

const failed = results.filter((r) => r.status === 'fail');
const waiting = results.some((r) => r.status === 'wait');
const icon = { pass: '✅', fail: '❌', wait: '⏳', note: 'ℹ️' };
const report = [
  `Claude Code **${version}** with cc-tune ${JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version}`,
  '',
  '| Check | Result | Detail |',
  '| --- | --- | --- |',
  ...results.map((r) => `| ${r.name} | ${icon[r.status]} ${r.status} | ${r.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`),
  '',
].join('\n');
if (reportFile) fs.writeFileSync(reportFile, report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
process.exit(failed.length ? 1 : waiting ? 2 : 0);
