import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyChange, isSensitiveKey } from '../src/safety.js';
import { redact } from '../src/ai.js';

const perm = { topic: 'Permission settings' };
const ui = { topic: 'Interface and terminal' };

test('plain interface settings are safe', () => {
  const r = classifyChange({ op: 'set', key: 'quietMode', value: true }, ui);
  assert.equal(r.sensitive, false);
  assert.equal(r.loosens, false);
});

test('security topics and key patterns are sensitive even when tightening', () => {
  const r = classifyChange({ op: 'set', key: 'permissions.blockNetwork', value: true }, perm);
  assert.equal(r.sensitive, true);
  assert.equal(r.loosens, false);
  assert.equal(isSensitiveKey('env', { topic: 'Memory and context' }), true);
  assert.equal(isSensitiveKey('statusLine', ui), true);
});

test('loosening is detected and warned about', () => {
  const loose = [
    { op: 'set', key: 'permissions.defaultMode', value: 'bypassPermissions' },
    { op: 'set', key: 'sandbox.enabled', value: false },
    { op: 'append', key: 'permissions.allow', value: 'Bash(*)' },
    { op: 'removeItem', key: 'permissions.deny', value: 'Read(./.env)' },
    { op: 'set', key: 'enableAllProjectMcpServers', value: true },
    { op: 'append', key: 'hooks.SessionStart', value: {} },
    { op: 'set', key: 'apiKeyHelper', value: '/bin/x' },
    { op: 'set', key: 'skipDangerousModePermissionPrompt', value: true },
  ];
  for (const ch of loose) {
    const r = classifyChange(ch, undefined);
    assert.equal(r.loosens, true, JSON.stringify(ch));
    assert.equal(r.sensitive, true);
    assert.match(r.warnings[0], /loosens security/);
  }
  const tight = classifyChange({ op: 'set', key: 'permissions.defaultMode', value: 'plan' }, perm);
  assert.equal(tight.loosens, false);
  const maybe = classifyChange({ op: 'unset', key: 'sandbox.enabled' }, { topic: 'Sandbox settings' });
  assert.equal(maybe.loosens, 'maybe');
});

test('secrets are redacted before anything is sent to claude -p', () => {
  const r = redact({ env: { TOKEN: 'abc', HOME_X: 'y' }, apiKeyHelper: '/bin/key', model: 'opus', nested: { password: 'p' } });
  assert.deepEqual(r.env, { TOKEN: '<redacted>', HOME_X: '<redacted>' });
  assert.equal(r.apiKeyHelper, '<redacted>');
  assert.equal(r.nested.password, '<redacted>');
  assert.equal(r.model, 'opus');
});
