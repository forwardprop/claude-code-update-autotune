import path from 'node:path';
import { toolHome } from './paths.js';
import { readJsonOrNull, writeJson } from './fsutil.js';

const DEFAULT_CONFIG = {
  // "off": the hook only tells you; "safe": the hook applies non-sensitive
  // suggestions by itself (with a backup) and tells you how to undo.
  autoApply: 'off',
  // Ask your own Claude Code (claude -p) for value suggestions. Off by default.
  ai: false,
};

export const CONFIG_KEYS = {
  autoApply: ['off', 'safe'],
  ai: [true, false],
};

function file(name, env) {
  return path.join(toolHome(env), name);
}

export function loadState(env) {
  return readJsonOrNull(file('state.json', env)) || {};
}

export function saveState(state, env) {
  writeJson(file('state.json', env), state);
}

export function loadConfig(env) {
  return { ...DEFAULT_CONFIG, ...(readJsonOrNull(file('config.json', env)) || {}) };
}

export function saveConfig(config, env) {
  writeJson(file('config.json', env), config);
}

export function loadPending(env) {
  return readJsonOrNull(file('pending.json', env));
}

export function savePending(pending, env) {
  writeJson(file('pending.json', env), pending);
}

export function clearPending(env) {
  writeJson(file('pending.json', env), null);
}
