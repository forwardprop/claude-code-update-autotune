import { SCOPES, settingsPaths } from './paths.js';
import { readJsonOrNull } from './fsutil.js';

export function splitKey(key) {
  return String(key).split('.');
}

export function getPath(obj, key) {
  let cur = obj;
  for (const part of splitKey(key)) {
    if (cur === null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function hasPath(obj, key) {
  return getPath(obj, key) !== undefined;
}

// Return a copy of obj with key set to value, creating objects on the way.
export function setPath(obj, key, value) {
  const root = structuredClone(obj ?? {});
  const parts = splitKey(key);
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (cur[p] === undefined) cur[p] = {};
    if (cur[p] === null || typeof cur[p] !== 'object' || Array.isArray(cur[p])) {
      throw new Error(`cannot set ${key}: ${parts.slice(0, i + 1).join('.')} is not an object`);
    }
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = structuredClone(value);
  return root;
}

// Return a copy of obj without key; empty parent objects created by us stay.
export function unsetPath(obj, key) {
  const root = structuredClone(obj ?? {});
  const parts = splitKey(key);
  let cur = root;
  for (let i = 0; i < parts.length - 1; i++) {
    cur = cur?.[parts[i]];
    if (cur === null || typeof cur !== 'object') return root;
  }
  delete cur[parts[parts.length - 1]];
  return root;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Merge the way Claude Code does for our purposes: objects merge, lists combine,
// scalars from the higher-precedence file win.
export function mergeSettings(lower, higher) {
  if (Array.isArray(lower) && Array.isArray(higher)) {
    return [...lower, ...higher.filter((x) => !lower.some((y) => JSON.stringify(y) === JSON.stringify(x)))];
  }
  if (isPlainObject(lower) && isPlainObject(higher)) {
    const out = { ...lower };
    for (const [k, v] of Object.entries(higher)) {
      out[k] = k in lower ? mergeSettings(lower[k], v) : v;
    }
    return out;
  }
  return higher === undefined ? lower : higher;
}

// Read the user, project and local settings files.
export function readAllSettings(opts = {}) {
  const paths = settingsPaths(opts);
  const files = {};
  for (const scope of SCOPES) {
    const data = readJsonOrNull(paths[scope]);
    files[scope] = { path: paths[scope], exists: data !== null, data: data ?? {} };
  }
  let effective = {};
  for (const scope of SCOPES) effective = mergeSettings(effective, files[scope].data);
  return { files, effective };
}

// Which files set a key.
export function scopesSetting(files, key) {
  return SCOPES.filter((s) => hasPath(files[s].data, key));
}
