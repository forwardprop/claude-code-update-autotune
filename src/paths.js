import os from 'node:os';
import path from 'node:path';

// Where Claude Code keeps user settings. CLAUDE_CONFIG_DIR moves it.
export function claudeConfigDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

// Where cc-tune keeps its own state, backups and caches.
export function toolHome(env = process.env) {
  return env.CC_TUNE_HOME || path.join(os.homedir(), '.cc-tune');
}

export const SCOPES = ['user', 'project', 'local'];

// The three settings files a user can edit, lowest precedence first.
export function settingsPaths({ env = process.env, projectDir = process.cwd() } = {}) {
  return {
    user: path.join(claudeConfigDir(env), 'settings.json'),
    project: path.join(projectDir, '.claude', 'settings.json'),
    local: path.join(projectDir, '.claude', 'settings.local.json'),
  };
}
