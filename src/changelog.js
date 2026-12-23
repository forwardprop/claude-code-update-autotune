import { compareVersions } from './version.js';

// Parse CHANGELOG.md into [{ version, entries: [text] }], newest first, as written.
// An entry is one top-level "- " bullet; indented continuation lines join it.
export function parseChangelog(markdown) {
  const releases = [];
  let current = null;
  let last = null;
  for (const raw of String(markdown).split(/\r?\n/)) {
    const head = raw.match(/^##\s+v?(\d+\.\d+\.\d+)\b/);
    if (head) {
      current = { version: head[1], entries: [] };
      releases.push(current);
      last = null;
      continue;
    }
    if (!current) continue;
    if (/^#/.test(raw)) {
      last = null;
      continue;
    }
    const bullet = raw.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      current.entries.push(bullet[1].trim());
      last = current.entries.length - 1;
      continue;
    }
    if (last !== null && /^\s{2,}\S/.test(raw)) {
      current.entries[last] = `${current.entries[last]} ${raw.trim()}`;
    } else if (raw.trim() === '') {
      last = null;
    }
  }
  return releases;
}

// Releases newer than `from` (exclusive) up to and including `to`.
// With no `from`, only the `to` release itself.
export function selectRange(releases, { from, to }) {
  return releases.filter((r) => {
    if (to && compareVersions(r.version, to) > 0) return false;
    if (from) return compareVersions(r.version, from) > 0;
    return to ? compareVersions(r.version, to) === 0 : true;
  });
}

// Has the changelog not caught up with this version yet? (A version it skips
// for good is not behind: a newer release is listed.)
export function isBehind(releases, version) {
  return !releases.some((r) => compareVersions(r.version, version) >= 0);
}

// The newest release listed, or null.
export function newestVersion(releases) {
  return releases.reduce((max, r) => (max === null || compareVersions(r.version, max) > 0 ? r.version : max), null);
}

// Backticked tokens in an entry, in order, without duplicates.
export function backtickTokens(entry) {
  const out = [];
  for (const m of String(entry).matchAll(/`([^`]+)`/g)) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}
