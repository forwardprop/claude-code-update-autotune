import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, run, SRC, releases } from './helpers.js';
import { pickScenario } from '../src/demo.js';

const REAL = '{\n  "model": "opus",\n  "env": { "MY_SECRET_TOKEN": "sk-real-do-not-show" },\n  "oldBanner": "mine"\n}\n';

function demoSandbox() {
  const sb = sandbox(REAL);
  const demoDir = path.join(sb.root, 'demo');
  return { sb, demoDir, extraEnv: { CC_TUNE_DEMO_DIR: demoDir } };
}

test('pickScenario finds the newest removed setting', () => {
  const s = pickScenario(releases());
  assert.deepEqual(s, { removedKey: 'oldBanner', removedIn: '3.0.1', from: '3.0.0', to: '3.0.2' });
});

test('demo runs the whole flow without reading or touching real settings', async () => {
  const { sb, demoDir, extraEnv } = demoSandbox();
  const setup = await run(sb, ['demo', ...SRC], { extraEnv });
  assert.equal(setup.code, 0);
  assert.match(setup.stdout, /3\.0\.0 and now have 3\.0\.2/);

  const check = await run(sb, ['--demo'], { extraEnv });
  assert.match(check.stdout, /3\.0\.0 → 3\.0\.2/);
  assert.match(check.stdout, /- oldBanner: "demo"/);
  assert.match(check.stdout, /cc-tune --demo apply/);

  const apply = await run(sb, ['--demo', 'apply'], { extraEnv, answers: ['y'] });
  assert.match(apply.stdout, /Applied 1 change/);
  const demoFile = path.join(demoDir, 'claude', 'settings.json');
  assert.equal(JSON.parse(fs.readFileSync(demoFile, 'utf8')).oldBanner, undefined);

  const undo = await run(sb, ['--demo', 'undo'], { extraEnv });
  assert.match(undo.stdout, /Undone/);
  assert.equal(JSON.parse(fs.readFileSync(demoFile, 'utf8')).oldBanner, 'demo');

  const all = setup.stdout + check.stdout + apply.stdout + undo.stdout;
  assert.ok(!all.includes('sk-real-do-not-show'));
  assert.ok(!all.includes('opus'));
  assert.ok(!all.includes(demoDir), 'the demo folder path is masked');
  assert.ok(!all.includes(sb.env.CLAUDE_CONFIG_DIR));
  // Real settings and real cc-tune state untouched.
  assert.equal(fs.readFileSync(sb.userFile, 'utf8'), REAL);
  assert.ok(!fs.existsSync(sb.env.CC_TUNE_HOME));
});

test('the security prompt shows in demo mode too', async () => {
  const { sb, extraEnv } = demoSandbox();
  await run(sb, ['demo', ...SRC], { extraEnv });
  const r = await run(sb, ['--demo', 'install-hook'], { extraEnv, answers: ['no'] });
  assert.match(r.asked.join('\n'), /Type "yes"/);
  assert.match(r.stdout, /Nothing was changed/);
});

test('--demo before cc-tune demo explains what to do', async () => {
  const { sb, extraEnv } = demoSandbox();
  await assert.rejects(run(sb, ['--demo'], { extraEnv }), /Run cc-tune demo first/);
});

test('demo --clean removes only a folder cc-tune made', async () => {
  const { sb, demoDir, extraEnv } = demoSandbox();
  await run(sb, ['demo', ...SRC], { extraEnv });
  const r = await run(sb, ['demo', '--clean'], { extraEnv });
  assert.match(r.stdout, /removed/);
  assert.ok(!fs.existsSync(demoDir));

  fs.mkdirSync(demoDir);
  fs.writeFileSync(path.join(demoDir, 'keep.txt'), 'mine');
  await assert.rejects(run(sb, ['demo', '--clean'], { extraEnv }), /not made by cc-tune demo/);
  await assert.rejects(run(sb, ['demo', ...SRC], { extraEnv }), /not made by cc-tune demo/);
  assert.ok(fs.existsSync(path.join(demoDir, 'keep.txt')));
});

test('demo hints point at --demo commands with colors on too', async () => {
  const { sb, extraEnv } = demoSandbox();
  await run(sb, ['demo', ...SRC], { extraEnv });
  // The sandbox sets NO_COLOR; turn colors back on like a real terminal.
  const env = { ...extraEnv, NO_COLOR: '', FORCE_COLOR: '1' };
  const check = await run(sb, ['--demo'], { extraEnv: env });
  const apply = await run(sb, ['--demo', 'apply'], { extraEnv: env, answers: ['y'] });
  const plain = (check.stdout + apply.stdout).replace(/\x1b\[[0-9;]*m/g, '');
  assert.match(plain, /Run cc-tune --demo apply/);
  assert.match(plain, /Undo with: cc-tune --demo undo/);
  assert.doesNotMatch(plain, /cc-tune (apply|undo)\b/);
});

test('demo masking hides Windows-style paths, also JSON-escaped', async () => {
  const { maskingStream } = await import('../src/cli.js');
  let got = '';
  const out = { write: (s) => (got += s) };
  const root = 'C:\\Users\\someone\\AppData\\Local\\Temp\\cc-tune-demo';
  const home = 'C:\\Users\\someone';
  const m = maskingStream(out, root, { hints: true, home });
  m.write(`${root}\\claude\\settings.json\n`);
  m.write(`${JSON.stringify({ command: `"${home}\\tool\\bin\\cc-tune.js" hook` })}\n`);
  assert.ok(!got.includes('someone'), got);
  assert.match(got, /\[demo\]\\claude\\settings\.json/);
  assert.match(got, /~\\\\tool/);
});
