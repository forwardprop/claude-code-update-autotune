// Decide whether a change touches security, and whether it loosens it.
// Sensitive changes are never applied without a separate, explicit "yes" per item,
// and are never applied by the hook or with --yes.

const SENSITIVE_TOPICS = new Set([
  'Permission settings',
  'Sandbox settings',
  'Hooks and automation',
  'MCP',
  'Authentication and providers',
  'Enterprise and managed settings',
]);

const SENSITIVE_KEY_PATTERNS = [
  /^permissions(\.|$)/,
  /^sandbox(\.|$)/,
  /^hooks(\.|$)/,
  /^env(\.|$)/,
  /^autoMode(\.|$)/,
  /Helper$/, // apiKeyHelper, otelHeadersHelper, ...
  /AuthRefresh$/,
  /CredentialExport$/,
  /^skip\w*Prompt$/,
  /^enableAllProjectMcpServers$/,
  /^enabledMcpjsonServers$/,
  /^disabledMcpjsonServers$/,
  /^enabledPlugins(\.|$)/,
  /^extraKnownMarketplaces(\.|$)/,
  /^disableAllHooks$/,
  /^allowedHttpHookUrls$/,
  /^httpHookAllowedEnvVars$/,
  /^statusLine(\.|$)/, // runs a command
  /^fileSuggestion(\.|$)/, // runs a command
  /^forceLogin/,
];

export function isSensitiveKey(key, info) {
  if (info && SENSITIVE_TOPICS.has(info.topic)) return true;
  return SENSITIVE_KEY_PATTERNS.some((re) => re.test(key));
}

// Values that switch a protection off or widen what runs without asking.
export const LOOSEN_RULES = [
  { key: 'permissions.defaultMode', when: (v) => ['bypassPermissions', 'acceptEdits', 'auto'].includes(v) },
  { key: 'permissions.disableBypassPermissionsMode', when: (v) => v !== 'disable' },
  { key: 'sandbox.enabled', when: (v) => v === false },
  { key: 'sandbox.autoAllowBashIfSandboxed', when: (v) => v === true },
  { key: 'sandbox.allowUnsandboxedCommands', when: (v) => v === true },
  { key: 'sandbox.failIfUnavailable', when: (v) => v === false },
  { key: 'sandbox.filesystem.disabled', when: (v) => v === true },
  { key: 'sandbox.enableWeakerNestedSandbox', when: (v) => v === true },
  { key: 'sandbox.enableWeakerNetworkIsolation', when: (v) => v === true },
  { key: 'enableAllProjectMcpServers', when: (v) => v === true },
  { key: 'skipDangerousModePermissionPrompt', when: (v) => v === true },
  { key: 'skipAutoPermissionPrompt', when: (v) => v === true },
  { key: 'permissions.blockReadsOutsideWorkingDirectories', when: (v) => v === false },
  { key: 'permissions.blockWritesOutsideWorkingDirectories', when: (v) => v === false },
  { key: 'permissions.denyInsteadOfPrompting', when: (v) => v === false },
  { key: 'autoMode.classifyAllShell', when: (v) => v === false },
];

// Lists where adding an entry loosens, and lists where removing one loosens.
const LOOSEN_ON_ADD = [
  'permissions.allow',
  'permissions.additionalDirectories',
  'sandbox.excludedCommands',
  'sandbox.filesystem.allowWrite',
  'sandbox.filesystem.allowRead',
  'sandbox.ignoreViolations',
  'enabledMcpjsonServers',
  'allowedMcpServers',
  'allowedHttpHookUrls',
];
const LOOSEN_ON_REMOVE = [
  'permissions.deny',
  'permissions.ask',
  'sandbox.filesystem.denyWrite',
  'sandbox.filesystem.denyRead',
  'deniedMcpServers',
  'disabledMcpjsonServers',
];

// Keys that run a command or inject one, so adding them widens what runs.
const RUNS_COMMANDS = [/^hooks(\.|$)/, /Helper$/, /AuthRefresh$/, /CredentialExport$/, /^statusLine(\.|$)/, /^fileSuggestion(\.|$)/, /^env(\.|$)/];

// Returns { sensitive, loosens: true|false|'maybe', warnings: [] }.
export function classifyChange(change, info) {
  const { op, key, value } = change;
  const sensitive = isSensitiveKey(key, info);
  const warnings = [];
  let loosens = false;

  const rule = LOOSEN_RULES.find((r) => r.key === key);
  if (rule) {
    if (op === 'set' && rule.when(value)) loosens = true;
    if (op === 'unset') loosens = 'maybe';
  }
  if (LOOSEN_ON_ADD.includes(key)) {
    if (op === 'append') loosens = true;
    if (op === 'set') loosens = 'maybe';
  }
  if (LOOSEN_ON_REMOVE.includes(key)) {
    if (op === 'removeItem' || op === 'unset') loosens = true;
    if (op === 'set') loosens = 'maybe';
  }
  if (RUNS_COMMANDS.some((re) => re.test(key)) && (op === 'set' || op === 'append')) {
    loosens = true;
    warnings.push('This makes Claude Code run a command or pass new environment values.');
  }
  if (sensitive && loosens === false && op === 'unset') loosens = 'maybe';

  if (loosens === true) warnings.unshift('This loosens security.');
  else if (loosens === 'maybe') warnings.unshift('This may loosen security. Check it before you approve.');
  return { sensitive: sensitive || loosens !== false, loosens, warnings };
}
