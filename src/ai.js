import { spawn } from 'node:child_process';
import { backtickTokens } from './changelog.js';
import { notEditable, refInfo } from './reference.js';
import { verifyProposal, proposalToSuggestion } from './analyze.js';
import { claudeCommand } from './version.js';

// Values under these keys can hold secrets. They never leave the machine in a prompt.
const REDACT = [/^env$/, /Helper$/, /AuthRefresh$/, /CredentialExport$/, /token/i, /secret/i, /password/i, /key$/i];

export function redact(value, keyPath = '') {
  if (Array.isArray(value)) return value.map((v) => redact(v, keyPath));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const p = keyPath ? `${keyPath}.${k}` : k;
      if (REDACT.some((re) => re.test(k)) || /^env\./.test(p)) {
        out[k] = v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).map((x) => [x, '<redacted>'])) : '<redacted>';
      } else {
        out[k] = redact(v, p);
      }
    }
    return out;
  }
  return value;
}

export function buildPrompt({ releases, ref, files, target }) {
  const lines = [];
  const keys = new Set();
  for (const r of releases) {
    for (const e of r.entries) {
      const named = backtickTokens(e).filter((t) => refInfo(ref, t) && !notEditable(refInfo(ref, t)));
      if (named.length === 0 && !/\bRemoved\b/.test(e)) continue;
      named.forEach((k) => keys.add(k));
      lines.push(`[${r.version}] ${e}`);
    }
  }
  if (lines.length === 0) return null;
  const keyInfo = [...keys].map((k) => `${k} (type: ${refInfo(ref, k).type || 'unknown'}, scope: ${refInfo(ref, k).scope})`);
  const current = {};
  for (const s of ['user', 'project', 'local']) current[s] = redact(files[s].data);

  return [
    'You review Claude Code release notes for one user and suggest settings changes worth adopting.',
    'Rules:',
    '- Only suggest keys from the "Settings named" list. Do not invent keys or features.',
    '- Every suggestion must quote, word for word, one release-note line below that names the key in backticks, and give that line\'s version.',
    `- Default scope is "${target}". Use "project" or "local" only if the key clearly belongs to one project.`,
    '- Skip anything that only matters to organizations (managed settings), and anything the user already has.',
    '- Prefer few, clearly useful suggestions. An empty list is a fine answer.',
    '- Reply with JSON only: an array of objects with fields',
    '  op ("set" | "unset" | "append" | "removeItem"), key, value (omit for unset), scope, version, quote, reason (one sentence).',
    '',
    'Release notes:',
    ...lines,
    '',
    'Settings named (from the official settings reference):',
    ...keyInfo,
    '',
    'Current settings (secrets redacted):',
    JSON.stringify(current, null, 2),
  ].join('\n');
}

// Pull the first JSON array out of a model reply. Accepts the plain array,
// a fenced block, or claude --output-format json's {"result": "..."} wrapper.
export function extractProposals(stdout) {
  let text = String(stdout).trim();
  try {
    const outer = JSON.parse(text);
    if (Array.isArray(outer)) return outer;
    if (outer && typeof outer.result === 'string') text = outer.result;
  } catch {
    /* not a wrapper */
  }
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end <= start) return [];
  try {
    const arr = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function runClaude(prompt, { env = process.env, timeoutMs = 180000 } = {}) {
  const [file, args] = claudeCommand([
    '-p',
    '--output-format', 'json',
    '--tools', '',
    '--max-turns', '1',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--settings', JSON.stringify({ disableAllHooks: true }),
  ], env);
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      env: { ...env, CC_TUNE_CHILD: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('claude -p took too long'));
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`could not run ${file}: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`claude -p exited with ${code}: ${err.trim().slice(0, 300)}`));
      else resolve(out);
    });
    child.stdin.end(prompt);
  });
}

// Ask Claude for value suggestions, then keep only the ones that pass verification.
export async function aiSuggestions(ctx, { env, run = runClaude } = {}) {
  const prompt = buildPrompt(ctx);
  if (!prompt) return { suggestions: [], rejected: [] };
  const stdout = await run(prompt, { env });
  const proposals = extractProposals(stdout);
  const suggestions = [];
  const rejected = [];
  for (const raw of proposals) {
    const p = { scope: ctx.target, ...raw };
    const v = verifyProposal(p, ctx);
    if (v.ok) suggestions.push(proposalToSuggestion(p, v.entry, ctx));
    else rejected.push({ proposal: raw, reason: v.reason });
  }
  return { suggestions, rejected };
}
