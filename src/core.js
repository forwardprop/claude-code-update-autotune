import { parseChangelog, selectRange } from './changelog.js';
import { parseReference, bundledReference } from './reference.js';
import { loadSource, CHANGELOG_URL, REFERENCE_URL } from './sources.js';
import { readAllSettings, getPath } from './settings.js';
import { analyze } from './analyze.js';
import { aiSuggestions } from './ai.js';
import { compareVersions, detectClaudeVersion } from './version.js';
import { loadState, saveState, loadPending, savePending } from './state.js';
import { commit } from './transaction.js';
import { settingsPaths } from './paths.js';

export async function loadReference({ file, env, fetchImpl } = {}) {
  try {
    const { text, from } = await loadSource({ name: 'settings-reference', url: REFERENCE_URL, file, env, fetchImpl });
    const ref = parseReference(text);
    if (Object.keys(ref).length >= 50 || file) return { ref, from };
  } catch (err) {
    if (file) throw err;
  }
  return { ref: bundledReference(), from: 'bundled snapshot' };
}

// Detect the version, read the changelog range since the last check, and
// build suggestions. Saves them as "pending" and remembers the version.
export async function runCheck(opts = {}) {
  const env = opts.env || process.env;
  const projectDir = opts.projectDir || process.cwd();
  const target = opts.scope || 'user';
  const state = loadState(env);

  const current = opts.to || detectClaudeVersion(env);
  if (!current) throw new Error('could not find Claude Code (`claude --version` failed). Pass --to <version> to say which version to check.');

  // since: undefined = since the last check; null = only the current release.
  const from = opts.since !== undefined ? opts.since : state.lastSeenVersion || null;
  if (from && compareVersions(current, from) <= 0 && opts.since === undefined) {
    return { upToDate: true, version: current, pending: loadPending(env) };
  }

  const cl = await loadSource({ name: 'changelog', url: CHANGELOG_URL, file: opts.changelog, env, fetchImpl: opts.fetchImpl });
  const releases = selectRange(parseChangelog(cl.text), { from, to: current });
  const { ref, from: refFrom } = await loadReference({ file: opts.reference, env, fetchImpl: opts.fetchImpl });
  const { files, effective } = readAllSettings({ env, projectDir });

  const ctx = { releases, ref, files, effective, target };
  const suggestions = analyze(ctx);
  let rejected = [];
  let aiError = null;
  if (opts.ai) {
    try {
      const r = await aiSuggestions(ctx, { env, run: opts.runAi });
      const have = new Set(suggestions.filter((s) => s.change).map((s) => JSON.stringify([s.change.op, s.key, s.scope])));
      for (const s of r.suggestions) {
        if (!have.has(JSON.stringify([s.change.op, s.key, s.scope]))) suggestions.push(s);
      }
      rejected = r.rejected;
    } catch (err) {
      aiError = err.message;
    }
  }

  // Keep what an earlier check found and you haven't applied yet; apply drops
  // anything the files have moved past.
  const prev = loadPending(env);
  let since = from;
  let read = releases.map((r) => r.version);
  if (prev && prev.projectDir === projectDir && Array.isArray(prev.suggestions)) {
    const ids = new Set(suggestions.map((s) => s.id));
    suggestions.push(...prev.suggestions.filter((s) => !ids.has(s.id)));
    if (prev.from === null || (since && prev.from && compareVersions(prev.from, since) < 0)) since = prev.from;
    read = [...new Set([...read, ...(prev.releases || [])])].sort((a, b) => compareVersions(b, a));
  }

  const pending = {
    createdAt: new Date().toISOString(),
    from: since,
    to: current,
    projectDir,
    releases: read,
    sources: { changelog: cl.from, reference: refFrom },
    suggestions,
    rejected,
    aiError,
  };
  savePending(pending, env);
  saveState({ ...state, lastSeenVersion: current, lastCheckedAt: pending.createdAt }, env);
  return { upToDate: false, version: current, pending };
}

// Split pending suggestions into what can be applied now. A change is stale if
// the file no longer holds the value it was computed against.
export function plan(pending, { env = process.env, projectDir, only } = {}) {
  const dir = projectDir || pending?.projectDir || process.cwd();
  const { files } = readAllSettings({ env, projectDir: dir });
  const paths = settingsPaths({ env, projectDir: dir });
  const safe = [];
  const sensitive = [];
  const stale = [];
  for (const s of pending?.suggestions || []) {
    if (s.kind !== 'change') continue;
    if (only && only.length && !only.includes(s.id)) continue;
    const now = getPath(files[s.scope].data, s.key);
    if (JSON.stringify(now) !== JSON.stringify(s.before)) {
      stale.push(s);
      continue;
    }
    const item = { suggestion: s, scope: s.scope, path: paths[s.scope] };
    (s.sensitive ? sensitive : safe).push(item);
  }
  return { safe, sensitive, stale };
}

export function commitItems(items, { env, note }) {
  return commit(
    items.map((it) => ({
      scope: it.scope,
      path: it.path,
      change: it.suggestion.change,
      suggestionId: it.suggestion.id,
      source: it.suggestion.source,
    })),
    { env, note }
  );
}

// Drop applied suggestions from pending.
export function markApplied(ids, env) {
  const pending = loadPending(env);
  if (!pending) return;
  pending.suggestions = pending.suggestions.filter((s) => !ids.includes(s.id));
  savePending(pending, env);
}
