import fs from 'node:fs';
import path from 'node:path';
import { toolHome } from './paths.js';
import { readTextOrNull, sha256, writeAtomic, writeJson, readJsonOrNull } from './fsutil.js';
import { getPath, setPath, unsetPath } from './settings.js';

function backupsDir(env) {
  return path.join(toolHome(env), 'backups');
}

// Apply one change to a parsed settings object and return the new object.
export function applyChange(data, change) {
  const { op, key, value } = change;
  if (op === 'set') return setPath(data, key, value);
  if (op === 'unset') return unsetPath(data, key);
  const list = getPath(data, key);
  if (list !== undefined && !Array.isArray(list)) throw new Error(`${key} is not a list`);
  const same = (x) => JSON.stringify(x) === JSON.stringify(value);
  if (op === 'append') return (list || []).some(same) ? data : setPath(data, key, [...(list || []), value]);
  if (op === 'removeItem') return setPath(data, key, (list || []).filter((x) => !same(x)));
  throw new Error(`unknown op ${op}`);
}

function newId() {
  const d = new Date();
  const stamp = d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

// Apply suggestions as one transaction: back up every file first, write, and record
// enough to undo. Each item: { scope, path, change, suggestionId, source }.
export function commit(items, { env = process.env, note = '' } = {}) {
  if (items.length === 0) return null;
  const byPath = new Map();
  for (const it of items) {
    if (!byPath.has(it.path)) byPath.set(it.path, []);
    byPath.get(it.path).push(it);
  }
  const id = newId();
  // The id only has whole seconds, and its random tail does not sort by time,
  // so order change sets by this counter instead.
  const seq = Math.max(0, ...listTransactions(env).map((t) => t.seq || 0)) + 1;
  const dir = path.join(backupsDir(env), id);
  fs.mkdirSync(dir, { recursive: true });

  // Compute everything before writing anything, so a bad change aborts cleanly.
  const plans = [];
  let n = 0;
  for (const [file, its] of byPath) {
    const beforeText = readTextOrNull(file);
    let data = beforeText === null ? {} : JSON.parse(beforeText);
    for (const it of its) data = applyChange(data, it.change);
    const afterText = `${JSON.stringify(data, null, 2)}\n`;
    plans.push({ file, beforeText, afterText, backup: `file-${n++}.json`, items: its });
  }

  const manifest = {
    id,
    seq,
    createdAt: new Date().toISOString(),
    note,
    undone: false,
    files: plans.map((p) => ({
      path: p.file,
      existed: p.beforeText !== null,
      backup: p.beforeText !== null ? p.backup : null,
      sha256Before: p.beforeText !== null ? sha256(p.beforeText) : null,
      sha256After: sha256(p.afterText),
    })),
    changes: items.map((it) => ({ scope: it.scope, path: it.path, change: it.change, suggestionId: it.suggestionId, source: it.source })),
  };
  for (const p of plans) {
    if (p.beforeText !== null) fs.writeFileSync(path.join(dir, p.backup), p.beforeText, { mode: 0o600 });
  }
  writeJson(path.join(dir, 'manifest.json'), manifest);
  for (const p of plans) writeAtomic(p.file, p.afterText);
  return manifest;
}

export function listTransactions(env = process.env) {
  const dir = backupsDir(env);
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((n) => readJsonOrNull(path.join(dir, n, 'manifest.json')))
    .filter(Boolean)
    .sort(newestFirst);
}

// Newest first. Change sets saved before seq existed have none and sort as 0,
// then by time and id as before.
function newestFirst(a, b) {
  const key = (t) => [t.seq || 0, t.createdAt || '', t.id];
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return ka[i] < kb[i] ? 1 : -1;
  }
  return 0;
}

// Undo a transaction (the newest one not yet undone, by default).
// Refuses if a file changed after cc-tune wrote it, unless force is set,
// so it never throws away edits you made later.
export function undo({ env = process.env, id = null, force = false } = {}) {
  const all = listTransactions(env);
  const tx = id ? all.find((t) => t.id === id || t.id.startsWith(id)) : all.find((t) => !t.undone);
  if (!tx) throw new Error(id ? `no change set ${id}` : 'nothing to undo');
  if (tx.undone) throw new Error(`change set ${tx.id} was already undone`);
  const dir = path.join(backupsDir(env), tx.id);

  const conflicts = [];
  for (const f of tx.files) {
    const now = readTextOrNull(f.path);
    if (now === null || sha256(now) !== f.sha256After) conflicts.push(f.path);
  }
  if (conflicts.length && !force) {
    const e = new Error(
      `these files changed after cc-tune wrote them:\n  ${conflicts.join('\n  ')}\n` +
        'Undoing would throw those edits away. Run with --force to undo anyway.'
    );
    e.code = 'ECONFLICT';
    throw e;
  }
  for (const f of tx.files) {
    if (f.existed) writeAtomic(f.path, fs.readFileSync(path.join(dir, f.backup), 'utf8'));
    else fs.rmSync(f.path, { force: true });
  }
  tx.undone = true;
  tx.undoneAt = new Date().toISOString();
  writeJson(path.join(dir, 'manifest.json'), tx);
  return { tx, conflicts };
}
