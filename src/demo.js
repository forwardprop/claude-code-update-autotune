import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseChangelog } from './changelog.js';
import { REMOVED_RE } from './analyze.js';
import { loadSource, CHANGELOG_URL } from './sources.js';
import { loadReference } from './core.js';
import { saveState } from './state.js';
import { writeJson, readJsonOrNull } from './fsutil.js';

// Demo mode keeps everything in its own folder: a made-up settings file, its
// own cc-tune state and backups. Your real settings are never read, so a
// screen recording shows nothing of yours.
const MARKER = '.cc-tune-demo';

export function demoRoot(env = process.env) {
  return env.CC_TUNE_DEMO_DIR || path.join(os.tmpdir(), 'cc-tune-demo');
}

export function demoEnv(env = process.env) {
  const root = demoRoot(env);
  const out = { ...env, CLAUDE_CONFIG_DIR: path.join(root, 'claude'), CC_TUNE_HOME: path.join(root, 'home') };
  delete out.CC_TUNE_CHILD;
  return out;
}

export function demoProject(env = process.env) {
  return path.join(demoRoot(env), 'project');
}

export function loadDemo(env = process.env) {
  const root = demoRoot(env);
  if (!fs.existsSync(path.join(root, MARKER))) return null;
  return readJsonOrNull(path.join(root, 'demo.json'));
}

// Delete the demo folder, but only if it is one cc-tune made.
export function cleanDemo(env = process.env) {
  const root = demoRoot(env);
  if (!fs.existsSync(root)) return false;
  if (!fs.existsSync(path.join(root, MARKER))) {
    throw new Error(`${root} exists but was not made by cc-tune demo; not touching it`);
  }
  fs.rmSync(root, { recursive: true, force: true });
  return true;
}

// Pick a release range that has something to show: the newest release note
// that removes a setting, read from the real changelog.
export function pickScenario(releases) {
  if (!releases.length) throw new Error('the changelog has no releases');
  for (let i = 0; i < releases.length; i++) {
    for (const entry of releases[i].entries) {
      const m = [...entry.matchAll(REMOVED_RE)][0];
      if (m && releases[i + 1]) {
        return { removedKey: m[1], removedIn: releases[i].version, from: releases[i + 1].version, to: releases[0].version };
      }
    }
  }
  const from = releases[Math.min(5, releases.length - 1)].version;
  return { removedKey: null, removedIn: null, from, to: releases[0].version };
}

// Build a fresh demo folder. Returns what was set up.
export async function setupDemo({ env = process.env, changelog, reference, fetchImpl } = {}) {
  cleanDemo(env);
  const root = demoRoot(env);
  const denv = demoEnv(env);
  fs.mkdirSync(path.join(root, 'claude'), { recursive: true });
  fs.mkdirSync(demoProject(env), { recursive: true });
  fs.writeFileSync(path.join(root, MARKER), 'Made by cc-tune demo. Safe to delete.\n');

  // Fetch into the demo's own cache so the recorded run doesn't wait on the network.
  const cl = await loadSource({ name: 'changelog', url: CHANGELOG_URL, file: changelog, env: denv, fetchImpl });
  await loadReference({ file: reference, env: denv, fetchImpl });
  const scenario = pickScenario(parseChangelog(cl.text));

  const settings = { model: 'sonnet', cleanupPeriodDays: 30, permissions: { allow: ['Bash(npm test)'] } };
  if (scenario.removedKey) settings[scenario.removedKey] = demoValue(scenario.removedKey);
  writeJson(path.join(root, 'claude', 'settings.json'), settings);
  saveState({ lastSeenVersion: scenario.from }, denv);
  const demo = { ...scenario, changelog: changelog ? path.resolve(changelog) : null, reference: reference ? path.resolve(reference) : null };
  writeJson(path.join(root, 'demo.json'), demo);
  return { root, settings, ...demo };
}

// A plausible value for the removed key, so the demo file looks real.
function demoValue(key) {
  if (/statusline/i.test(key)) return { type: 'command', command: 'echo demo' };
  if (/^(enable|disable|show|hide|use)/i.test(key) || /enabled$/i.test(key)) return true;
  return 'demo';
}
