import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { auditSettings } from '../src/audit.js';
import { sandbox, run } from './helpers.js';

const file = (data, p = '/x/settings.json') => ({ path: p, exists: true, data });
const none = { path: '/none', exists: false, data: {} };

test('audit finds nothing in ordinary settings', () => {
  const f = auditSettings({
    user: file({ model: 'sonnet', permissions: { allow: ['Bash(npm test)', 'Read'], deny: ['Read(./.env)'] } }),
    project: none,
    local: none,
  });
  assert.deepEqual(f, []);
});

test('audit flags bypass mode, broad allow rules and loosened keys, high first', () => {
  const f = auditSettings({
    user: file({
      permissions: { defaultMode: 'bypassPermissions', allow: ['Bash', 'Edit(*)', 'WebFetch', 'Bash(git status)'] },
      skipDangerousModePermissionPrompt: true,
      enableAllProjectMcpServers: true,
    }),
    project: none,
    local: file({ sandbox: { enabled: false } }, '/p/.claude/settings.local.json'),
  });
  const keys = f.map((x) => `${x.severity} ${x.key} ${x.shown}`);
  assert.deepEqual(keys.slice(0, 2).sort(), ['high permissions.allow "Bash"', 'high permissions.defaultMode "bypassPermissions"']);
  assert.ok(keys.includes('medium permissions.allow "Edit(*)"'));
  assert.ok(keys.includes('low permissions.allow "WebFetch"'));
  assert.ok(keys.includes('medium skipDangerousModePermissionPrompt true'));
  assert.ok(keys.includes('medium enableAllProjectMcpServers true'));
  assert.ok(keys.includes('low sandbox.enabled false'));
  assert.ok(!keys.some((k) => k.includes('git status')));
  assert.equal(f.find((x) => x.key === 'sandbox.enabled').scope, 'local');
});

test('audit flags secret-looking env values in the shared project file without showing them', () => {
  const f = auditSettings({
    user: file({ env: { GITHUB_TOKEN: 'ghp_user_file_is_private' } }),
    project: file({ env: { GITHUB_TOKEN: 'ghp_do_not_print', DEBUG: '1', API_KEY: '' }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'x' }, { type: 'command', command: 'y' }] }] } }),
    local: none,
  });
  assert.deepEqual(f.map((x) => `${x.severity} ${x.key} ${x.shown}`), ['high env.GITHUB_TOKEN <value hidden>', 'low hooks 2 commands']);
  assert.ok(!JSON.stringify(f).includes('ghp_'));
});

test('cc-tune audit prints findings, changes nothing, and works in --json', async () => {
  const settings = { permissions: { allow: ['Bash'] }, env: { MY_SECRET: 'shh' } };
  const sb = sandbox(settings);
  const before = fs.readFileSync(sb.userFile, 'utf8');
  fs.mkdirSync(path.join(sb.project, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(sb.project, '.claude', 'settings.json'), JSON.stringify({ env: { MY_SECRET: 'shh' } }));
  const r = await run(sb, ['audit', '--project', sb.project]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /HIGH\s+permissions\.allow: "Bash"/);
  assert.match(r.stdout, /env\.MY_SECRET: <value hidden>/);
  assert.match(r.stdout, /2 findings: 2 high, 0 medium, 0 low/);
  assert.doesNotMatch(r.stdout, /shh/);
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(sb.env.CC_TUNE_HOME, 'backups')));

  assert.match(r.stdout, /! Allow rules that cover a whole tool .*\(1 found\)/);
  assert.match(r.stdout, /✓ Hook commands in the shared project file/);

  const j = JSON.parse((await run(sb, ['audit', '--json', '--project', sb.project])).stdout);
  assert.equal(j.findings.length, 2);
  assert.equal(j.checked.find((x) => x.id === 'project-secrets').findings, 1);
  assert.equal(j.files.filter((f) => f.exists).length, 2);
  assert.match(j.notChecked, /permission modes switched inside a session/);
});

test('a clean audit still says what it read and checked, and what it cannot see', async () => {
  const clean = sandbox({ model: 'opus' });
  const c = await run(clean, ['audit', '--project', clean.project]);
  assert.match(c.stdout, /1 file read/);
  assert.match(c.stdout, /read\s+user\s/);
  assert.match(c.stdout, /no file project /);
  assert.equal((c.stdout.match(/✓ /g) || []).length, 5);
  assert.match(c.stdout, /Not checked: options given when Claude Code starts/);
  assert.match(c.stdout, /All 5 checks passed/);

  const empty = sandbox();
  const e = await run(empty, ['audit', '--project', empty.project]);
  assert.match(e.stdout, /No settings files found, so Claude Code runs with its defaults/);
});
