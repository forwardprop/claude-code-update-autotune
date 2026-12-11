import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// The official settings reference ("All settings") lists every key in an index
// table: | [`key`](#anchor) | description | topic | scope |
// and gives each key a section with a "**Type**:" line.
export function parseReference(markdown) {
  const keys = Object.create(null);
  const lines = String(markdown).split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\|\s*\[`([^`]+)`\]\([^)]*\)\s*\|(.*)\|([^|]*)\|([^|]*)\|\s*$/);
    if (m) keys[m[1]] = { topic: m[3].trim(), scope: m[4].trim(), type: null };
  }
  let section = null;
  for (const line of lines) {
    const h = line.match(/^###\s+`([^`]+)`\s*$/);
    if (h) {
      section = keys[h[1]] ? h[1] : null;
      continue;
    }
    if (/^#{1,2}\s/.test(line)) section = null;
    if (!section || keys[section].type) continue;
    const t = line.match(/^\*\s+\*\*Type\*\*:\s*(.*)$/);
    if (t) keys[section].type = normalizeType(t[1]);
  }
  return keys;
}

function normalizeType(text) {
  const s = text.trim().toLowerCase();
  if (s.startsWith('boolean')) return 'boolean';
  if (s.startsWith('integer') || s.startsWith('number')) return 'number';
  if (s.startsWith('string')) return 'string';
  if (s.startsWith('array') || s.startsWith('list')) return 'array';
  if (s.startsWith('object')) return 'object';
  return null;
}

// A snapshot shipped with the package, used when the docs can't be downloaded.
export function bundledReference() {
  const file = fileURLToPath(new URL('../data/settings-index.json', import.meta.url));
  return Object.assign(Object.create(null), JSON.parse(fs.readFileSync(file, 'utf8')).keys);
}

// Look a key up without falling into Object.prototype ("constructor", "toString").
export function refInfo(ref, key) {
  return Object.prototype.hasOwnProperty.call(ref, key) ? ref[key] : undefined;
}

// Which of our editable files a key may live in, from the reference's Scope column.
export function allowedScopes(info) {
  if (!info) return [];
  const s = info.scope.toLowerCase();
  if (s.includes('any file')) return ['user', 'project', 'local'];
  const out = [];
  if (/\buser\b/.test(s)) out.push('user');
  if (/\bproject\b/.test(s)) out.push('project');
  if (/\blocal\b/.test(s)) out.push('local');
  return out;
}

// Managed-only keys and ~/.claude.json (global config) keys are not ours to write.
export function notEditable(info) {
  return !!info && allowedScopes(info).length === 0;
}
