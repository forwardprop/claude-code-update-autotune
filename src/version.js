import { execFileSync } from 'node:child_process';

// Compare dotted numeric versions: -1, 0 or 1. Non-numeric parts sort as 0.
export function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function parseVersionOutput(text) {
  const m = String(text).match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}

// The program and arguments that run Claude Code. CC_TUNE_CLAUDE_CMD replaces
// `claude`; a .js/.cjs/.mjs file there runs with this Node, because Windows
// cannot start a script file by its #! line.
export function claudeCommand(args, env = process.env) {
  const cmd = env.CC_TUNE_CLAUDE_CMD || 'claude';
  if (/\.(c|m)?js$/i.test(cmd)) return [process.execPath, [cmd, ...args]];
  return [cmd, args];
}

// Ask the installed Claude Code for its version. Returns null if it isn't installed.
export function detectClaudeVersion(env = process.env) {
  const [file, args] = claudeCommand(['--version'], env);
  try {
    const out = execFileSync(file, args, {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...env, CC_TUNE_CHILD: '1' },
    });
    return parseVersionOutput(out);
  } catch {
    return null;
  }
}
