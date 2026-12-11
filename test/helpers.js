import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { main } from '../src/cli.js';
import { parseReference } from '../src/reference.js';
import { parseChangelog } from '../src/changelog.js';

export const FIX = fileURLToPath(new URL('./fixtures/', import.meta.url));
export const CHANGELOG = path.join(FIX, 'CHANGELOG.md');
export const REFERENCE = path.join(FIX, 'settings-reference.md');
export const FAKE_CLAUDE = path.join(FIX, 'fake-claude.cjs');

export const ref = () => parseReference(fs.readFileSync(REFERENCE, 'utf8'));
export const releases = () => parseChangelog(fs.readFileSync(CHANGELOG, 'utf8'));

// A throwaway home: Claude Code config dir, cc-tune home and a project folder.
export function sandbox(userSettings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-tune-test-'));
  const env = {
    PATH: process.env.PATH,
    CLAUDE_CONFIG_DIR: path.join(root, 'claude'),
    CC_TUNE_HOME: path.join(root, 'home'),
    CC_TUNE_CLAUDE_CMD: FAKE_CLAUDE,
    NO_COLOR: '1',
  };
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  const userFile = path.join(env.CLAUDE_CONFIG_DIR, 'settings.json');
  if (userSettings !== undefined) {
    fs.writeFileSync(userFile, typeof userSettings === 'string' ? userSettings : JSON.stringify(userSettings, null, 2));
  }
  return { root, env, project, userFile, readUser: () => JSON.parse(fs.readFileSync(userFile, 'utf8')) };
}

// Run the CLI in-process. answers: lines typed at prompts.
export async function run(sb, args, { answers = [], runAi, extraEnv = {} } = {}) {
  let stdout = '';
  const out = new PassThrough();
  out.on('data', (d) => (stdout += d));
  const asked = [];
  const queue = [...answers];
  const prompter = () => ({
    ask(q) {
      asked.push(q);
      return Promise.resolve(queue.length ? queue.shift() : '');
    },
    close() {},
  });
  const prevCwd = process.cwd();
  process.chdir(sb.project);
  try {
    const code = await main(args, { stdout: out, env: { ...sb.env, ...extraEnv }, prompter, runAi });
    return { code, stdout, asked };
  } finally {
    process.chdir(prevCwd);
  }
}

export const SRC = ['--changelog', CHANGELOG, '--reference', REFERENCE];
