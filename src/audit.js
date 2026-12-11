// A read-only look at the settings you have now, for anything that switches a
// protection off or lets Claude Code do more without asking. It never changes
// a file and never prints the value of an env entry.
import { SCOPES } from './paths.js';
import { getPath } from './settings.js';
import { LOOSEN_RULES } from './safety.js';

const ORDER = { high: 0, medium: 1, low: 2 };

// What audit looks at, in the order it reports them, so a clean result still
// says what was checked.
export const AUDIT_CHECKS = [
  { id: 'bypass', label: 'Bypass-permissions or other less-asking default mode (permissions.defaultMode)' },
  { id: 'broad-allow', label: 'Allow rules that cover a whole tool (Bash, Edit, Write, WebFetch)' },
  { id: 'protections', label: `Settings that switch a protection off (${LOOSEN_RULES.length - 1} keys: sandbox, permission prompts, MCP auto-approve, ...)` },
  { id: 'project-secrets', label: 'Secret-looking env values in the shared project file (.claude/settings.json)' },
  { id: 'project-hooks', label: 'Hook commands in the shared project file' },
];

// What audit cannot see, said once in its output.
export const AUDIT_LIMITS =
  'Not checked: options given when Claude Code starts (such as --dangerously-skip-permissions), permission modes switched inside a session, and managed (organization) settings.';

// Why each loosened key matters, and how much. Keys not listed here are "medium".
const KEY_NOTES = {
  'permissions.defaultMode': {
    severity: (v) => (v === 'bypassPermissions' ? 'high' : 'low'),
    why: (v) =>
      v === 'bypassPermissions'
        ? 'Every permission prompt is skipped, so tools run without asking.'
        : `Starts sessions in "${v}" mode, which asks less than the default.`,
  },
  'skipDangerousModePermissionPrompt': { severity: 'medium', why: 'Skips the warning before bypass-permissions mode.' },
  'skipAutoPermissionPrompt': { severity: 'low', why: 'Skips the warning before auto mode.' },
  'enableAllProjectMcpServers': { severity: 'medium', why: "Approves every MCP server in a project's .mcp.json without asking." },
  'sandbox.enabled': { severity: 'low', why: 'The sandbox is switched off in this file.' },
  'permissions.disableBypassPermissionsMode': { severity: 'low', why: 'Bypass-permissions mode is not disabled here.' },
};

// Allow rules broad enough to cover a whole tool.
const BROAD_ALLOW = [
  { re: /^Bash(\((\*|\*\*|:\*)\))?$/, severity: 'high', why: 'Lets Claude Code run any shell command without asking.' },
  { re: /^(Edit|Write|MultiEdit)(\((\*|\*\*)\))?$/, severity: 'medium', why: 'Lets Claude Code change any file without asking.' },
  { re: /^WebFetch(\(\*\))?$/, severity: 'low', why: 'Lets Claude Code fetch any web address without asking.' },
];

const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|CREDENTIAL)/i;

function note(key, value) {
  const n = KEY_NOTES[key];
  if (!n) return { severity: 'medium', why: 'Switches a protection off or widens what runs without asking.' };
  return {
    severity: typeof n.severity === 'function' ? n.severity(value) : n.severity,
    why: typeof n.why === 'function' ? n.why(value) : n.why,
  };
}

function countHookCommands(hooks) {
  let n = 0;
  for (const groups of Object.values(hooks || {})) {
    for (const g of Array.isArray(groups) ? groups : []) {
      for (const h of Array.isArray(g?.hooks) ? g.hooks : []) if (h && h.type === 'command') n++;
    }
  }
  return n;
}

// files: { user|project|local: { path, exists, data } } as readAllSettings returns.
// Returns findings sorted high → low: { severity, scope, path, key, shown, why }.
export function auditSettings(files) {
  const findings = [];
  for (const scope of SCOPES) {
    const f = files[scope];
    if (!f || !f.exists) continue;
    const data = f.data || {};
    const add = (check, severity, key, shown, why) => findings.push({ check, severity, scope, path: f.path, key, shown, why });

    for (const rule of LOOSEN_RULES) {
      const v = getPath(data, rule.key);
      if (v !== undefined && rule.when(v)) {
        const n = note(rule.key, v);
        add(rule.key === 'permissions.defaultMode' ? 'bypass' : 'protections', n.severity, rule.key, JSON.stringify(v), n.why);
      }
    }

    const allow = getPath(data, 'permissions.allow');
    for (const entry of Array.isArray(allow) ? allow : []) {
      const hit = BROAD_ALLOW.find((b) => typeof entry === 'string' && b.re.test(entry.trim()));
      if (hit) add('broad-allow', hit.severity, 'permissions.allow', JSON.stringify(entry), hit.why);
    }

    if (scope === 'project') {
      // .claude/settings.json is meant to be committed, so anyone with the repo can read it.
      const env = getPath(data, 'env');
      for (const [name, value] of Object.entries(env && typeof env === 'object' ? env : {})) {
        if (SECRET_NAME.test(name) && typeof value === 'string' && value.trim() !== '') {
          add('project-secrets', 'high', `env.${name}`, '<value hidden>', 'Looks like a secret in a file that is usually committed to git. Move it to settings.local.json or your shell.');
        }
      }
      const n = countHookCommands(getPath(data, 'hooks'));
      if (n) {
        add('project-hooks', 'low', 'hooks', `${n} command${n > 1 ? 's' : ''}`, 'This shared project file runs commands on your machine. Read them before you trust the project.');
      }
    }
  }
  return findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
