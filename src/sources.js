import fs from 'node:fs';
import path from 'node:path';
import { toolHome } from './paths.js';
import { readTextOrNull, writeAtomic } from './fsutil.js';

export const CHANGELOG_URL =
  'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md';
export const REFERENCE_URL = 'https://code.claude.com/docs/en/settings-reference.md';

const DAY = 24 * 60 * 60 * 1000;

// Read a source from a local file, a fresh cache, or the network, in that order.
// If the network fails, fall back to a stale cache rather than giving up.
export async function loadSource({ name, url, file, env = process.env, maxAgeMs = DAY, fetchImpl = globalThis.fetch }) {
  if (file) {
    const text = readTextOrNull(file);
    if (text === null) throw new Error(`cannot read ${file}`);
    return { text, from: file };
  }
  const cacheFile = path.join(toolHome(env), 'cache', `${name}.md`);
  let stat = null;
  try {
    stat = fs.statSync(cacheFile);
  } catch {
    stat = null;
  }
  if (stat && Date.now() - stat.mtimeMs < maxAgeMs) {
    return { text: fs.readFileSync(cacheFile, 'utf8'), from: `${url} (cached)` };
  }
  try {
    if (!fetchImpl) throw new Error('fetch is not available in this Node.js');
    const res = await fetchImpl(url, { headers: { 'user-agent': 'cc-tune' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    writeAtomic(cacheFile, text);
    return { text, from: url };
  } catch (err) {
    if (stat) {
      return { text: fs.readFileSync(cacheFile, 'utf8'), from: `${url} (stale cache: ${err.message})` };
    }
    throw new Error(`could not download ${url}: ${err.message}`);
  }
}
