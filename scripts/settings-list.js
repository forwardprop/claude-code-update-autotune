// Compare a freshly downloaded settings list with the one in the repository, and
// refuse one that looks damaged. The watch workflow commits the result with
// nobody reading it first, so an empty, cut-off or reformatted page must stop here.
import { allowedScopes } from '../src/reference.js';

const MIN_KEYS = 50; // the same floor cc-tune uses for the live reference
const MAX_LOST = 10; // settings, or types, that may disappear in one refresh

export function problems(before, after) {
  const out = [];
  const keys = Object.keys(after);
  if (keys.length < MIN_KEYS) out.push(`only ${keys.length} settings found (at least ${MIN_KEYS} expected)`);

  // These strings go into a public file and into a commit message.
  const oddKeys = keys.filter((k) => !/^[A-Za-z][\w.-]{0,99}$/.test(k));
  if (oddKeys.length) out.push(`${oddKeys.length} setting name(s) in an unexpected form`);
  const oddTopics = keys.filter((k) => !/^[A-Za-z][A-Za-z ,&/()-]{1,59}$/.test(after[k].topic));
  if (oddTopics.length) out.push(`unexpected topic for ${sample(oddTopics)}`);
  // The scope decides which files cc-tune may write a setting to.
  const oddScopes = keys.filter((k) => !knownScope(after[k]));
  if (oddScopes.length) out.push(`unknown scope for ${sample(oddScopes)}`);

  const lost = Object.keys(before).filter((k) => !(k in after));
  if (lost.length > MAX_LOST) out.push(`${lost.length} settings disappeared at once`);
  // A page cut off after its index still lists every key, but loses the types.
  const untyped = Object.keys(before).filter((k) => k in after && before[k].type && !after[k].type);
  if (untyped.length > MAX_LOST) out.push(`${untyped.length} settings lost their type at once`);
  return out;
}

function knownScope(info) {
  if (/^(managed|global config)$/i.test(info.scope)) return true;
  return allowedScopes(info).length > 0 && /^(any file|(user|project|local|managed|,|or|and|\s)+)$/i.test(info.scope);
}

function sample(list) {
  const safe = list.filter((k) => /^[\w.-]{1,60}$/.test(k)).slice(0, 5).join(', ');
  return `${list.length} setting(s)${safe ? ` (${safe})` : ''}`;
}

export function diff(before, after) {
  const same = (a, b) => a.topic === b.topic && a.scope === b.scope && a.type === b.type;
  return {
    added: Object.keys(after).filter((k) => !(k in before)),
    removed: Object.keys(before).filter((k) => !(k in after)),
    changed: Object.keys(after).filter((k) => k in before && !same(before[k], after[k])),
  };
}

export function describe({ added, removed, changed }) {
  const line = (title, list) => (list.length ? `${title}: ${list.slice(0, 20).join(', ')}${list.length > 20 ? ` and ${list.length - 20} more` : ''}\n` : '');
  return line('Added', added) + line('Removed', removed) + line('Changed', changed);
}
