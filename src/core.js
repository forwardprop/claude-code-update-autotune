import { parseChangelog, selectRange, isBehind, newestVersion } from './changelog.js';
import { parseReference, bundledReference } from './reference.js';
import { loadSource, CHANGELOG_URL, REFERENCE_URL } from './sources.js';
import { readAllSettings, getPath } from './settings.js';
import { analyze } from './analyze.js';
import { aiSuggestions } from './ai.js';
import { compareVersions, detectClaudeVersion } from './version.js';
import { loadState, saveState, loadPending, savePending } from './state.js';
import { commit } from './transaction.js';
import { settingsPaths } from './paths.js';

export async function loadReference({ file, env, fetchImpl, maxAgeMs } = {}) {
  try {
    const { text, from } = await loadSource({ name: 'settings-reference', url: REFERENCE_URL, file, env, fetchImpl, maxAgeMs });
    const ref = parseReference(text);
    if (Object.keys(ref).length >= 50 || file) return { ref, from };
  } catch (err) {
    if (file) throw err;
  }
  return { ref: bundledReference(), from: 'bundled snapshot' };
}

// Detect the version, read the changelog range since the last check, and
// build suggestions. Saves them as "pending" and remembers how far it has read.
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

  // A saved copy can be older than the installed version. Then download both
  // sources again: the settings reference saved with it is just as old.
  const load = (maxAgeMs) => loadSource({ name: 'changelog', url: CHANGELOG_URL, file: opts.changelog, env, fetchImpl: opts.fetchImpl, maxAgeMs });
  let cl = await load();
  let all = parseChangelog(cl.text);
  const stale = !opts.changelog && isBehind(all, current);
  if (stale && cl.from !== CHANGELOG_URL) {
    cl = await load(0);
    all = parseChangelog(cl.text);
  }
  // Still no entry: it lands shortly after a release, or you are offline.
  const missing = isBehind(all, current) ? current : null;
  const releases = selectRange(all, { from, to: current });
  const { ref, from: refFrom } = await loadReference({ file: opts.reference, env, fetchImpl: opts.fetchImpl, maxAgeMs: stale ? 0 : undefined });
  const { files, effective } = readAllSettings({ env, projectDir });

  // On a first run only the current release is read, but a model pinned long ago
  // is worth knowing about, so look for newer models in the older releases too.
  const modelReleases = from ? releases : all.filter((r) => compareVersions(r.version, current) <= 0);
  const ctx = { releases, modelReleases, ref, files, effective, target };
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
    missing,
    projectDir,
    releases: read,
    sources: { changelog: cl.from, reference: refFrom },
    suggestions,
    rejected,
    aiError,
  };
  savePending(pending, env);
  // Remember only what was really read, so a release whose notes were missing
  // is picked up by a later check.
  let seen = current;
  if (missing) {
    const newest = newestVersion(all);
    seen = from && (!newest || compareVersions(from, newest) > 0) ? from : newest;
  }
  saveState({ ...state, lastSeenVersion: seen ?? undefined, lastCheckedAt: pending.createdAt }, env);
  return { upToDate: false, version: current, pending, read: releases.length };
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
