import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheck, plan, commitItems, markApplied } from './core.js';
import { loadConfig, loadState, saveState, loadPending } from './state.js';
import { detectClaudeVersion, compareVersions } from './version.js';
import { getPath } from './settings.js';
import { classifyChange } from './safety.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const HOOK_MARK = 'cc-tune';

export function binPath() {
  return fileURLToPath(new URL('../bin/cc-tune.js', import.meta.url));
}

export function defaultHookCommand() {
  return `"${process.execPath}" "${binPath()}" hook`;
}

export function hookEntry(command) {
  return { matcher: 'startup', hooks: [{ type: 'command', command, timeout: 30 }] };
}

function isOurEntry(entry) {
  return JSON.stringify(entry).includes(HOOK_MARK) && JSON.stringify(entry).includes(' hook');
}

// The change that installs the SessionStart hook. It touches `hooks`, so it is
// security-sensitive and needs your explicit yes like any other such change.
export function installHookSuggestion(userData, command = defaultHookCommand()) {
  const list = getPath(userData, 'hooks.SessionStart');
  if (Array.isArray(list) && list.some(isOurEntry)) return null;
  const change = { op: 'append', key: 'hooks.SessionStart', value: hookEntry(command) };
  return {
    id: 'install-hook',
    kind: 'change',
    origin: 'cc-tune',
    key: 'hooks.SessionStart',
    change,
    scope: 'user',
    before: list,
    source: { version: '-', entry: 'cc-tune install-hook' },
    reason: 'Runs cc-tune when a Claude Code session starts, to notice updates.',
    ...classifyChange(change, { topic: 'Hooks and automation' }),
  };
}

export function uninstallHookSuggestions(userData) {
  const list = getPath(userData, 'hooks.SessionStart');
  if (!Array.isArray(list)) return [];
  return list.filter(isOurEntry).map((entry, i) => {
    const change = { op: 'removeItem', key: 'hooks.SessionStart', value: entry };
    return {
      id: `uninstall-hook-${i}`,
      kind: 'change',
      origin: 'cc-tune',
      key: 'hooks.SessionStart',
      change,
      scope: 'user',
      before: list,
      source: { version: '-', entry: 'cc-tune uninstall-hook' },
      reason: 'Removes the cc-tune SessionStart hook.',
      ...classifyChange(change, { topic: 'Hooks and automation' }),
    };
  });
}

function autoApplySafe(pending, env) {
  const { safe } = plan(pending, { env });
  if (safe.length === 0) return null;
  const tx = commitItems(safe, { env, note: `auto-applied by the hook after Claude Code ${pending.to}` });
  markApplied(safe.map((it) => it.suggestion.id), env);
  return { id: tx.id, count: safe.length, version: pending.to };
}

function counts(pending) {
  const s = pending?.suggestions || [];
  return {
    changes: s.filter((x) => x.kind === 'change').length,
    sensitive: s.filter((x) => x.kind === 'change' && x.sensitive).length,
    fresh: s.filter((x) => x.kind === 'new').length,
    notices: s.filter((x) => x.kind === 'notice').length,
  };
}

function summary(pending) {
  const c = counts(pending);
  const parts = [];
  if (c.changes) parts.push(`${c.changes} change${c.changes > 1 ? 's' : ''} to review${c.sensitive ? ` (${c.sensitive} security-sensitive)` : ''}`);
  if (c.fresh) parts.push(`${c.fresh} new setting${c.fresh > 1 ? 's' : ''}`);
  if (c.notices) parts.push(`${c.notices} note${c.notices > 1 ? 's' : ''} on settings you use`);
  return parts.join(', ');
}

// apply only writes changes; new settings and notes are for reading, which
// status shows. Point at the command that can show what is waiting.
function nextStep(pending) {
  return counts(pending).changes ? 'Run cc-tune status to see them, cc-tune apply to apply them.' : 'Run cc-tune status to see them.';
}

// Runs from the SessionStart hook. Must be quick and must never break a session:
// every failure turns into a short message, never a non-zero exit.
export async function runHook({ env = process.env, now = Date.now(), spawnBackground = defaultSpawn, fetchImpl } = {}) {
  if (env.CC_TUNE_CHILD) return null; // our own `claude -p` run; don't recurse
  const config = loadConfig(env);
  const state = loadState(env);
  const messages = [];

  if (state.unannounced) {
    const u = state.unannounced;
    messages.push(`cc-tune applied ${u.count} settings change${u.count > 1 ? 's' : ''} after Claude Code ${u.version}. Undo: cc-tune undo`);
    delete state.unannounced;
    saveState(state, env);
  }

  const current = detectClaudeVersion(env);
  const updated = current && (!state.lastSeenVersion || compareVersions(current, state.lastSeenVersion) > 0);
  // The last try may not have found this version's notes yet (or may still be
  // running in the background). Try again after an hour, not at every start.
  const tried = state.tried?.version === current && now - Date.parse(state.tried.at) < HOUR;

  if (updated && !tried) {
    const from = state.lastSeenVersion || null;
    saveState({ ...state, tried: { version: current, at: new Date(now).toISOString() } }, env);
    let news = true;
    if (config.ai) {
      // claude -p is too slow for a startup hook, so analyze in the background.
      const args = ['check', '--ai', '--quiet', '--to', current, '--since', from || 'none'];
      if (config.autoApply === 'safe') args.push('--auto-apply-safe');
      spawnBackground(args, env);
      messages.push(`cc-tune: Claude Code ${current} is new. Reviewing its changelog in the background; run cc-tune status when you like.`);
    } else {
      const { pending, read } = await runCheck({ env, to: current, fetchImpl });
      news = read > 0 || !pending.missing;
      if (config.autoApply === 'safe') {
        const done = autoApplySafe(pending, env);
        if (done) messages.push(`cc-tune applied ${done.count} settings change${done.count > 1 ? 's' : ''} from Claude Code ${current}. Undo: cc-tune undo`);
      }
      const left = loadPending(env);
      const rest = summary(left);
      if (rest && news) messages.push(`cc-tune: Claude Code ${current}: ${rest}. ${nextStep(left)}`);
    }
    const st = loadState(env);
    if (news) saveState({ ...st, lastRemindedAt: new Date(now).toISOString() }, env);
  } else {
    const left = loadPending(env);
    const rest = summary(left);
    const last = state.lastRemindedAt ? Date.parse(state.lastRemindedAt) : 0;
    if (rest && now - last > DAY) {
      messages.push(`cc-tune: still waiting since Claude Code ${state.lastSeenVersion}: ${rest}. ${nextStep(left)}`);
      saveState({ ...loadState(env), lastRemindedAt: new Date(now).toISOString() }, env);
    }
  }
  return messages.length ? messages.join('\n') : null;
}

// Background run started by the hook, after the AI check, when autoApply is "safe".
export function autoApplyAfterCheck(pending, env) {
  const done = autoApplySafe(pending, env);
  if (done) saveState({ ...loadState(env), unannounced: done }, env);
  return done;
}

function defaultSpawn(args, env) {
  const child = spawn(process.execPath, [binPath(), ...args], {
    env: { ...env },
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}
