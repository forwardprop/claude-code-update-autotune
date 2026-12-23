import crypto from 'node:crypto';
import { backtickTokens } from './changelog.js';
import { allowedScopes, notEditable, refInfo } from './reference.js';
import { getPath, scopesSetting } from './settings.js';
import { classifyChange } from './safety.js';
import { compareVersions } from './version.js';
import { SCOPES } from './paths.js';
import { announcedModel, pinnedModels } from './models.js';

export function docsLink(key) {
  return `https://code.claude.com/docs/en/settings-reference#${key.toLowerCase().replace(/\./g, '-')}`;
}

function makeId(parts) {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 6);
}

export const REMOVED_RE = /\bRemoved\s+(?:the\s+)?`([^`]+)`\s+(?:setting|key)\b/g;

function esc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Short plain words like `model` or `env` also name hook fields, frontmatter and
// flags, so for those the entry must say it is about a setting.
export function talksAboutSetting(entry, key) {
  if (/[.A-Z]/.test(key)) return true;
  return /\bsettings?\b|settings\.json/i.test(entry);
}

// Does this "Added ..." entry introduce the key as a setting, rather than just
// mention it (a warning about it, a hook field with the same name, ...)?
export function introducesSetting(entry, key) {
  if (!/^Added\b/.test(entry)) return false;
  const k = esc(key);
  return (
    new RegExp(`^Added\\s+(?:(?:an?|the|new)\\s+){0,2}(?:setting\\s+)?\`${k}\`(?!\\s+(?:to|and)\\b)`).test(entry) ||
    new RegExp(`\`${k}\`,?\\s+(?:a\\s+)?(?:new\\s+)?setting\\b`).test(entry) ||
    new RegExp(`\\bsettings?\\s+\`${k}\``).test(entry)
  );
}

// Build suggestions from the changelog alone. Nothing here guesses a value:
// the only changes it proposes are deleting keys that the changelog says were removed.
export function analyze({ releases, modelReleases = releases, ref, files, effective, target = 'user' }) {
  const out = [];
  const seenNew = new Set();
  const seen = new Set();
  const notices = new Map();

  const push = (s) => {
    const sig = JSON.stringify([s.kind, s.change ?? s.key, s.scope, s.source.version, s.source.entry]);
    if (seen.has(sig)) return;
    seen.add(sig);
    s.id = makeId(sig);
    out.push(s);
  };

  for (const release of releases) {
    for (const entry of release.entries) {
      const source = { version: release.version, entry };

      // 1. Keys the changelog says were removed, and that a file of yours still holds.
      for (const m of entry.matchAll(REMOVED_RE)) {
        const key = m[1];
        for (const scope of scopesSetting(files, key)) {
          const change = { op: 'unset', key };
          push({
            kind: 'change',
            origin: 'changelog',
            key,
            change,
            scope,
            before: getPath(files[scope].data, key),
            source,
            reason: 'The changelog says this setting was removed, and your file still has it.',
            ...classifyChange(change, refInfo(ref, key)),
          });
        }
      }

      // 2. Settings the entry names, checked against the official reference.
      const managedEntry = /\bmanaged\b|\bMDM\b|managed-settings/i.test(entry);
      for (const key of backtickTokens(entry)) {
        const info = refInfo(ref, key);
        if (!info || notEditable(info)) continue;
        const setIn = scopesSetting(files, key);
        if (setIn.length === 0 && !managedEntry && introducesSetting(entry, key)) {
          if (!allowedScopes(info).includes(target) || seenNew.has(key)) continue;
          seenNew.add(key);
          push({
            kind: 'new',
            origin: 'changelog',
            key,
            scope: target,
            source,
            reason: 'New setting in this release. You have not set it.',
            docs: docsLink(key),
            sensitive: classifyChange({ op: 'set', key }, info).sensitive,
            warnings: classifyChange({ op: 'set', key }, info).sensitive ? ['Security-related: read what it does before you set it.'] : [],
          });
        } else if (setIn.length > 0 && !managedEntry && talksAboutSetting(entry, key)) {
          const deprecated = /\bDeprecated\b/.test(entry);
          const existing = notices.get(key);
          if (existing) {
            existing.more.push(source);
            if (deprecated && !existing.warnings.length) existing.warnings.push('Deprecated: check whether you still need it.');
            continue;
          }
          const n = {
            kind: 'notice',
            origin: 'changelog',
            key,
            scope: setIn.join(', '),
            source,
            more: [],
            reason: 'This release changes something about a setting you use.',
            docs: docsLink(key),
            sensitive: false,
            warnings: deprecated ? ['Deprecated: check whether you still need it.'] : [],
          };
          notices.set(key, n);
          push(n);
        }
      }
    }
  }

  // 3. New models, when a file of yours names an older one of the same family.
  // Releases come newest first, so each pin hears about the newest model only.
  const told = new Set();
  const pins = pinnedModels(files);
  for (const release of modelReleases) {
    for (const entry of release.entries) {
      const added = announcedModel(entry);
      if (!added) continue;
      for (const pin of pins) {
        const where = `${pin.scope} ${pin.key}`;
        if (told.has(where) || pin.model.family !== added.family || compareVersions(pin.model.version, added.version) >= 0) continue;
        told.add(where);
        push({
          kind: 'notice',
          origin: 'changelog',
          key: pin.key,
          pinned: pin.model.id,
          scope: pin.scope,
          source: { version: release.version, entry },
          more: [],
          reason: `Pinned to ${pin.model.id}, so you stay on it. ${added.id} is out. ${pin.follow}`,
          docs: docsLink(pin.key.split('.')[0]),
          sensitive: false,
          warnings: [],
        });
      }
    }
  }
  return out;
}

// Does this changelog entry talk about this key? Requires the key (or, for a
// nested key, its last part) to appear in backticks.
export function entryMentionsKey(entry, key) {
  const tokens = backtickTokens(entry);
  if (tokens.includes(key)) return true;
  const parts = key.split('.');
  if (parts.length > 1 && tokens.includes(parts[parts.length - 1])) return true;
  return false;
}

function typeOk(type, value) {
  if (!type) return true;
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'string') return typeof value === 'string';
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  return true;
}

// Check a proposed change against the changelog and the reference.
// Returns { ok: true, entry } when it holds, or { ok: false, reason }.
export function verifyProposal(p, { releases, ref, files }) {
  if (!p || typeof p !== 'object') return { ok: false, reason: 'not an object' };
  const { op, key, scope } = p;
  if (!['set', 'unset', 'append', 'removeItem'].includes(op)) return { ok: false, reason: `unknown op ${op}` };
  if (typeof key !== 'string' || !key) return { ok: false, reason: 'no key' };
  if (!SCOPES.includes(scope)) return { ok: false, reason: `unknown scope ${scope}` };
  const release = releases.find((r) => r.version === p.version);
  if (!release) return { ok: false, reason: `version ${p.version} is not in the analyzed range` };
  const quote = typeof p.quote === 'string' ? p.quote.trim() : '';
  if (quote.length < 12) return { ok: false, reason: 'quote is missing or too short' };
  const entry = release.entries.find((e) => e.includes(quote));
  if (!entry) return { ok: false, reason: `quote is not in the ${p.version} changelog` };
  if (!entryMentionsKey(entry, key)) return { ok: false, reason: `the quoted entry does not name ${key}` };

  const info = refInfo(ref, key);
  const current = getPath(files[scope].data, key);
  if (op === 'unset') {
    if (current === undefined) return { ok: false, reason: `${key} is not set in ${scope} settings` };
    return { ok: true, entry };
  }
  if (!info) return { ok: false, reason: `${key} is not in the official settings reference` };
  if (notEditable(info) || !allowedScopes(info).includes(scope)) return { ok: false, reason: `${key} cannot go in ${scope} settings (${info.scope})` };
  if (!('value' in p)) return { ok: false, reason: 'no value' };
  if (op === 'set') {
    if (!typeOk(info.type, p.value)) return { ok: false, reason: `value does not match type ${info.type}` };
    if (JSON.stringify(current) === JSON.stringify(p.value)) return { ok: false, reason: 'already set to that value' };
  } else {
    if (current !== undefined && !Array.isArray(current)) return { ok: false, reason: `${key} is not a list` };
    if (info.type && info.type !== 'array') return { ok: false, reason: `${key} is not a list` };
    const has = (current || []).some((x) => JSON.stringify(x) === JSON.stringify(p.value));
    if (op === 'append' && has) return { ok: false, reason: 'already in the list' };
    if (op === 'removeItem' && !has) return { ok: false, reason: 'not in the list' };
  }
  return { ok: true, entry };
}

// Turn a verified proposal into a suggestion.
export function proposalToSuggestion(p, entry, { ref, files }) {
  const change = { op: p.op, key: p.key };
  if (p.op !== 'unset') change.value = p.value;
  const s = {
    kind: 'change',
    origin: 'ai',
    key: p.key,
    change,
    scope: p.scope,
    before: getPath(files[p.scope].data, p.key),
    source: { version: p.version, entry },
    reason: String(p.reason || '').slice(0, 300),
    docs: refInfo(ref, p.key) ? docsLink(p.key) : undefined,
    ...classifyChange(change, refInfo(ref, p.key)),
  };
  s.id = makeId([s.change, s.scope, s.source.version]);
  return s;
}
