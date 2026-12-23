import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, plan, commitItems, markApplied } from './core.js';
import { runHook, autoApplyAfterCheck, installHookSuggestion, uninstallHookSuggestions } from './hook.js';
import { undo, listTransactions } from './transaction.js';
import { loadPending, loadState, loadConfig, saveConfig, CONFIG_KEYS } from './state.js';
import { readAllSettings } from './settings.js';
import { settingsPaths, SCOPES } from './paths.js';
import { demoRoot, demoEnv, demoProject, loadDemo, setupDemo, cleanDemo } from './demo.js';
import { auditSettings, AUDIT_CHECKS, AUDIT_LIMITS } from './audit.js';
import { makeColors, colorEnabled, renderSuggestion, renderChange, makePrompter, truncate, sourceText } from './ui.js';

const HELP = `cc-tune: settings suggestions for each Claude Code update

Usage:
  cc-tune [check]          Find what changed since the last check and list suggestions
  cc-tune apply [id...]    Preview and apply suggestions (one approval; security items one by one)
  cc-tune undo [id]        Put your settings back as they were before the last apply
  cc-tune history          List applied change sets
  cc-tune status           Show the last seen version and what is waiting
  cc-tune audit            Check your current settings for loosened security (read-only)
  cc-tune install-hook     Run cc-tune at every Claude Code session start (--command to override)
  cc-tune uninstall-hook   Remove that hook
  cc-tune config [k v]     Show or set options (autoApply: off|safe, ai: true|false)
  cc-tune hook             What the SessionStart hook runs (prints JSON for Claude Code)
  cc-tune demo             Set up a made-up settings file for recording a demo (--clean removes it)

Options:
  --since <ver>     Check releases after this version (default: last seen; "none" = only the current one)
  --to <ver>        Treat this as the installed Claude Code version
  --scope <s>       Where suggestions go: user (default), project, local
  --project <dir>   Project folder for project/local settings (default: current folder)
  --ai              Also ask your Claude Code (claude -p) for value suggestions; each one is verified
  --changelog <f>   Read the changelog from a file instead of GitHub
  --reference <f>   Read the settings reference from a file instead of the docs site
  --yes, -y         Apply non-sensitive changes without asking (security items are never applied this way)
  --force           With undo: undo even if the files changed since
  --demo            Use the demo folder from cc-tune demo instead of your real settings
  --json            Print machine-readable output
  --no-color        No colors
  --help, -h        This help
  --version, -V     cc-tune's version
`;

const BOOL_FLAGS = new Set(['ai', 'yes', 'force', 'json', 'no-color', 'help', 'version', 'quiet', 'auto-apply-safe', 'demo', 'clean']);
const SHORT = { y: 'yes', h: 'help', V: 'version', q: 'quiet' };

export function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      opts._.push(...argv.slice(i + 1));
      break;
    }
    let name = null;
    let inline;
    if (a.startsWith('--')) {
      [name, inline] = a.slice(2).split(/=(.*)/s);
    } else if (/^-[a-zA-Z]$/.test(a)) {
      name = SHORT[a[1]];
      if (!name) throw new Error(`unknown option ${a}`);
    } else {
      opts._.push(a);
      continue;
    }
    if (BOOL_FLAGS.has(name)) {
      opts[name] = true;
    } else if (['since', 'to', 'scope', 'project', 'changelog', 'reference', 'command'].includes(name)) {
      const v = inline !== undefined ? inline : argv[++i];
      if (v === undefined) throw new Error(`--${name} needs a value`);
      opts[name] = v;
    } else {
      throw new Error(`unknown option --${name}`);
    }
  }
  return opts;
}

function toolVersion() {
  const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  return pkg.version;
}

function printReport(pending, c, out) {
  const s = pending.suggestions || [];
  const changes = s.filter((x) => x.kind === 'change');
  const safe = changes.filter((x) => !x.sensitive);
  const sens = changes.filter((x) => x.sensitive);
  const fresh = s.filter((x) => x.kind === 'new');
  const notes = s.filter((x) => x.kind === 'notice');
  const range = pending.from ? `${pending.from} → ${pending.to}` : pending.to;
  out.write(`${c.bold(`Claude Code ${range}`)} ${c.dim(`(${pending.releases.length} release${pending.releases.length === 1 ? '' : 's'} read)`)}\n\n`);
  if (pending.missing) {
    out.write(c.yellow(`The changelog has no entry for ${pending.missing} yet. cc-tune will read it on a later check.\n`));
    if (s.length) out.write('\n');
  } else if (s.length === 0) {
    out.write('Nothing in these release notes touches your settings.\n');
    out.write(`To check the settings you have now for loosened security, run ${c.cyan('cc-tune audit')}.\n`);
  }
  const section = (title, list) => {
    if (!list.length) return;
    out.write(`${c.bold(title)}\n`);
    for (const x of list) out.write(`${renderSuggestion(x, c, { index: x.id })}\n`);
    out.write('\n');
  };
  section('Changes you can apply', safe);
  section('Security-sensitive changes (each needs your own yes)', sens);
  section('New settings to look at (cc-tune does not pick a value for you)', fresh);
  section('Release notes about settings you use', notes);
  if (pending.aiError) out.write(c.yellow(`AI suggestions failed: ${pending.aiError}\n`));
  if (pending.rejected?.length) {
    out.write(c.dim(`${pending.rejected.length} AI suggestion(s) dropped because they did not match the changelog or the settings reference.\n`));
  }
  if (changes.length) out.write(`Run ${c.cyan('cc-tune apply')} to preview and apply.\n`);
}

async function cmdCheck(opts, ctx) {
  const { out, c, env } = ctx;
  const res = await runCheck({
    env,
    to: opts.to,
    since: opts.since === 'none' ? null : opts.since,
    scope: opts.scope,
    projectDir: opts.project,
    changelog: opts.changelog,
    reference: opts.reference,
    ai: !!opts.ai,
    runAi: ctx.runAi,
    fetchImpl: ctx.fetchImpl,
  });
  if (res.upToDate) {
    if (opts.json) out.write(`${JSON.stringify({ upToDate: true, version: res.version }, null, 2)}\n`);
    else if (!opts.quiet) out.write(`Claude Code ${res.version}: nothing new since the last check. Use --since <version> to look further back.\n`);
    return 0;
  }
  if (opts['auto-apply-safe']) autoApplyAfterCheck(res.pending, env);
  if (opts.json) out.write(`${JSON.stringify(res.pending, null, 2)}\n`);
  else if (!opts.quiet) printReport(res.pending, c, out);
  return 0;
}

async function confirmAndCommit({ safe, sensitive }, opts, ctx, note) {
  const { out, c, env } = ctx;
  const chosen = [];
  const interactive = !opts.yes;
  const prompter = interactive ? ctx.prompter() : null;
  try {
    if (safe.length) {
      out.write(`${c.bold('These changes will be written:')}\n`);
      for (const it of safe) {
        out.write(`  ${renderChange(it.suggestion.change, it.suggestion.before, c)}  ${c.dim(it.path)}\n`);
        out.write(c.dim(`      from ${sourceText(it.suggestion.source, 120)}\n`));
      }
      let ok = !!opts.yes;
      if (!ok) {
        const a = await prompter.ask(`Apply ${safe.length} change${safe.length > 1 ? 's' : ''}? A backup is saved first. [y/N] `);
        ok = /^y(es)?$/i.test(a);
      }
      if (ok) chosen.push(...safe);
      else out.write('Skipped.\n');
    }
    if (sensitive.length) {
      if (!interactive) {
        out.write(c.yellow(`${sensitive.length} security-sensitive change(s) not applied: they need your own yes. Run cc-tune apply without --yes.\n`));
      } else {
        out.write(`\n${c.bold(c.red('Security-sensitive changes'))} ${c.dim('(asked one at a time)')}\n`);
        for (const it of sensitive) {
          out.write(`${renderSuggestion(it.suggestion, c)}\n    ${c.dim(it.path)}\n`);
          const a = await prompter.ask('Type "yes" to apply this one (anything else skips): ');
          if (a.toLowerCase() === 'yes') chosen.push(it);
          else out.write('Skipped.\n');
        }
      }
    }
  } finally {
    prompter?.close();
  }
  if (!chosen.length) {
    out.write('Nothing was changed.\n');
    return null;
  }
  const tx = commitItems(chosen, { env, note });
  out.write(`${c.green(`Applied ${chosen.length} change${chosen.length > 1 ? 's' : ''}.`)} Backup: ${tx.id}\n`);
  out.write(`Undo with: ${c.cyan('cc-tune undo')}\n`);
  return { tx, chosen };
}

async function cmdApply(opts, ctx) {
  const { out, c, env } = ctx;
  const pending = loadPending(env);
  const waiting = pending?.suggestions?.length || 0;
  if (!waiting) {
    out.write('No changes waiting. Run cc-tune check first.\n');
    return 0;
  }
  if (!pending.suggestions.some((s) => s.kind === 'change')) {
    out.write(`Nothing to apply: the ${waiting} waiting suggestion${waiting > 1 ? 's are' : ' is'} for you to read and decide, not for cc-tune to write.\n`);
    out.write(`Run ${c.cyan('cc-tune status')} to see ${waiting > 1 ? 'them' : 'it'}.\n`);
    return 0;
  }
  const p = plan(pending, { env, projectDir: opts.project, only: opts._ });
  for (const s of p.stale) out.write(c.yellow(`Skipping ${s.id} (${s.key}): the file changed since the check. Run cc-tune check --since ${pending.from || 'none'} to refresh.\n`));
  if (!p.safe.length && !p.sensitive.length) {
    out.write('Nothing to apply.\n');
    return 0;
  }
  const res = await confirmAndCommit(p, opts, ctx, `cc-tune apply (Claude Code ${pending.to})`);
  if (res) markApplied(res.chosen.map((it) => it.suggestion.id), env);
  return 0;
}

async function cmdUndo(opts, ctx) {
  const { out, c, env } = ctx;
  try {
    const { tx } = undo({ env, id: opts._[0], force: opts.force });
    out.write(`${c.green('Undone')} ${tx.id}: ${tx.changes.length} change${tx.changes.length > 1 ? 's' : ''} reverted.\n`);
    for (const f of tx.files) out.write(c.dim(`  restored ${f.path}${f.existed ? '' : ' (removed: it did not exist before)'}\n`));
    return 0;
  } catch (err) {
    out.write(`${c.red('Not undone:')} ${err.message}\n`);
    return 1;
  }
}

function cmdHistory(opts, ctx) {
  const { out, c, env } = ctx;
  const all = listTransactions(env);
  if (opts.json) {
    out.write(`${JSON.stringify(all, null, 2)}\n`);
    return 0;
  }
  if (!all.length) out.write('No change sets yet.\n');
  for (const t of all) {
    out.write(`${c.bold(t.id)} ${t.undone ? c.dim('(undone)') : ''} ${c.dim(t.note || '')}\n`);
    for (const ch of t.changes) out.write(`  ${ch.change.op} ${ch.change.key} ${c.dim(`(${ch.scope})`)}\n`);
  }
  return 0;
}

function cmdStatus(opts, ctx) {
  const { out, env } = ctx;
  const state = loadState(env);
  const pending = loadPending(env);
  const config = loadConfig(env);
  const info = {
    lastSeenVersion: state.lastSeenVersion || null,
    lastCheckedAt: state.lastCheckedAt || null,
    waiting: (pending?.suggestions || []).length,
    config,
  };
  if (opts.json) out.write(`${JSON.stringify(info, null, 2)}\n`);
  else {
    out.write(`Last seen Claude Code: ${info.lastSeenVersion || 'never checked'}\n`);
    out.write(`Suggestions waiting: ${info.waiting}\n`);
    out.write(`autoApply: ${config.autoApply}, ai: ${config.ai}\n`);
    if (info.waiting) {
      out.write('\n');
      printReport(pending, ctx.c, out);
    }
  }
  return 0;
}

function cmdAudit(opts, ctx) {
  const { out, c, env } = ctx;
  const { files } = readAllSettings({ env, projectDir: opts.project || process.cwd() });
  const findings = auditSettings(files);
  const fileList = SCOPES.map((scope) => ({ scope, path: files[scope].path, exists: files[scope].exists }));
  const checked = AUDIT_CHECKS.map((ch) => ({ ...ch, findings: findings.filter((f) => f.check === ch.id).length }));
  if (opts.json) {
    out.write(`${JSON.stringify({ findings, checked, files: fileList, notChecked: AUDIT_LIMITS }, null, 2)}\n`);
    return 0;
  }
  const read = fileList.filter((f) => f.exists).length;
  out.write(`${c.bold('Security check of your Claude Code settings')} ${c.dim(`(${read} file${read === 1 ? '' : 's'} read, nothing changed)`)}\n\n`);
  const tag = { high: c.red('HIGH  '), medium: c.yellow('MEDIUM'), low: c.dim('LOW   ') };
  for (const f of findings) {
    out.write(`${tag[f.severity]} ${c.bold(f.key)}: ${f.shown}  ${c.dim(`(${f.scope} settings)`)}\n`);
    out.write(`       ${f.why}\n`);
    out.write(c.dim(`       ${f.path}\n`));
  }
  if (findings.length) out.write('\n');

  out.write(`${c.bold('Files')}\n`);
  for (const f of fileList) out.write(`  ${f.exists ? 'read   ' : c.dim('no file')} ${f.scope.padEnd(7)} ${c.dim(f.path)}\n`);
  out.write(`\n${c.bold('Checked')}\n`);
  for (const ch of checked) {
    out.write(ch.findings ? `  ${c.red('!')} ${ch.label} ${c.red(`(${ch.findings} found)`)}\n` : `  ${c.green('✓')} ${ch.label}\n`);
  }
  out.write(c.dim(`  ${AUDIT_LIMITS}\n`));
  out.write('\n');

  if (!findings.length) {
    out.write(c.green(read ? `All ${checked.length} checks passed: nothing loosened in your settings files.\n` : 'No settings files found, so Claude Code runs with its defaults. Nothing loosened.\n'));
    return 0;
  }
  const count = (sev) => findings.filter((f) => f.severity === sev).length;
  out.write(`${findings.length} finding${findings.length === 1 ? '' : 's'}: ${count('high')} high, ${count('medium')} medium, ${count('low')} low.\n`);
  out.write(c.dim("These are cc-tune's own rules, not an official list. cc-tune changes nothing here; edit the file yourself if you agree.\n"));
  return 0;
}

function cmdConfig(opts, ctx) {
  const { out, env } = ctx;
  const config = loadConfig(env);
  const [key, raw] = opts._;
  if (!key) {
    out.write(`${JSON.stringify(config, null, 2)}\n`);
    return 0;
  }
  if (!(key in CONFIG_KEYS)) throw new Error(`unknown option ${key}; options: ${Object.keys(CONFIG_KEYS).join(', ')}`);
  if (raw === undefined) {
    out.write(`${JSON.stringify(config[key])}\n`);
    return 0;
  }
  const value = raw === 'true' ? true : raw === 'false' ? false : raw;
  if (!CONFIG_KEYS[key].includes(value)) throw new Error(`${key} must be one of: ${CONFIG_KEYS[key].join(', ')}`);
  saveConfig({ ...config, [key]: value }, env);
  out.write(`${key} = ${JSON.stringify(value)}\n`);
  if (key === 'autoApply' && value === 'safe') {
    out.write('The hook will now apply non-sensitive changes by itself after an update, with a backup. Security-sensitive ones still wait for you.\n');
  }
  return 0;
}

async function cmdInstallHook(opts, ctx, install) {
  const { out, env } = ctx;
  const paths = settingsPaths({ env });
  const { files } = readAllSettings({ env });
  const items = install
    ? [installHookSuggestion(files.user.data, opts.command)].filter(Boolean)
    : uninstallHookSuggestions(files.user.data);
  if (!items.length) {
    out.write(install ? 'The cc-tune hook is already installed.\n' : 'No cc-tune hook found.\n');
    return 0;
  }
  const sensitive = items.map((s) => ({ suggestion: s, scope: 'user', path: paths.user }));
  const res = await confirmAndCommit({ safe: [], sensitive }, { ...opts, yes: false }, ctx, install ? 'install-hook' : 'uninstall-hook');
  return res ? 0 : 1;
}

async function cmdHook(ctx) {
  const { out, env } = ctx;
  let message = null;
  try {
    message = await runHook({ env });
  } catch (err) {
    message = `cc-tune hook could not finish: ${err.message}`;
  }
  if (message) out.write(`${JSON.stringify({ systemMessage: message })}\n`);
  return 0;
}

// In demo mode, show the demo folder as [demo] so its location never appears
// on screen, and point the hints at the demo commands.
// Paths also appear JSON-escaped (on Windows "C:\\Users\\..."), so mask both forms.
export function maskingStream(out, root, { hints = false, home = os.homedir() } = {}) {
  const forms = (p) => {
    const escaped = JSON.stringify(p).slice(1, -1);
    return escaped === p ? [p] : [escaped, p];
  };
  const swaps = [...forms(root).map((f) => [f, '[demo]'])];
  if (home && home.length > 1) swaps.push(...forms(home).map((f) => [f, '~']));
  return {
    write(s) {
      let t = String(s);
      for (const [from, to] of swaps) t = t.split(from).join(to);
      // Not \b: in color output the hint starts right after "\x1b[36m", and
      // "m" next to "c" is no word boundary.
      if (hints) t = t.replace(/(^|[^\w-]|\x1b\[[\d;]*m)cc-tune (apply|undo|check|status)\b/g, '$1cc-tune --demo $2');
      return out.write(t);
    },
    get isTTY() {
      return out.isTTY;
    },
  };
}

async function cmdDemo(opts, ctx) {
  const { out, c, env } = ctx;
  if (opts.clean) {
    const removed = cleanDemo(env);
    out.write(removed ? 'Demo folder removed.\n' : 'No demo folder to remove.\n');
    return 0;
  }
  const d = await setupDemo({ env, changelog: opts.changelog, reference: opts.reference, fetchImpl: ctx.fetchImpl });
  const shown = maskingStream(out, d.root);
  shown.write(`${c.bold('Demo ready.')} Nothing here reads or changes your real settings.\n`);
  shown.write(c.dim(`  Demo settings: ${path.join('[demo]', 'claude', 'settings.json')}\n`));
  shown.write(c.dim(`  Pretends you last saw Claude Code ${d.from} and now have ${d.to}${d.removedKey ? ` (${d.removedIn} removed \`${d.removedKey}\`)` : ''}.\n\n`));
  shown.write('Record these:\n');
  shown.write(`  ${c.cyan('cc-tune --demo')}               ${c.dim('finds the update and lists suggestions')}\n`);
  shown.write(`  ${c.cyan('cc-tune --demo apply')}         ${c.dim('preview, one yes, backup, apply')}\n`);
  shown.write(`  ${c.cyan('cc-tune --demo install-hook')}  ${c.dim('a security-sensitive change: asks you to type yes')}\n`);
  shown.write(`  ${c.cyan('cc-tune --demo undo')}          ${c.dim('puts the last change set back (run it again for the one before)')}\n`);
  shown.write(`\nRun ${c.cyan('cc-tune demo')} again to start over, or ${c.cyan('cc-tune demo --clean')} to remove it.\n`);
  return 0;
}

export async function main(argv, io = {}) {
  let out = io.stdout || process.stdout;
  let env = io.env || process.env;
  const opts = parseArgs(argv);
  if (opts.demo) {
    const d = loadDemo(env);
    if (!d) throw new Error('no demo set up yet. Run cc-tune demo first.');
    out = maskingStream(out, demoRoot(env), { hints: true });
    env = demoEnv(env);
    opts.project = demoProject(io.env || process.env);
    opts.to ??= d.to;
    opts.changelog ??= d.changelog || undefined;
    opts.reference ??= d.reference || undefined;
  }
  const c = makeColors(!opts['no-color'] && !opts.json && colorEnabled(out, env));
  const ctx = {
    out,
    env,
    c,
    config: loadConfig(env),
    prompter: io.prompter || (() => makePrompter({ input: io.stdin || process.stdin, output: io.stderr || process.stderr })),
    runAi: io.runAi,
    fetchImpl: io.fetchImpl,
  };
  if (opts.help) {
    out.write(HELP);
    return 0;
  }
  if (opts.version) {
    out.write(`${toolVersion()}\n`);
    return 0;
  }
  if (opts.scope && !SCOPES.includes(opts.scope)) throw new Error(`--scope must be one of: ${SCOPES.join(', ')}`);
  const cmd = opts._.shift() || 'check';
  switch (cmd) {
    case 'check':
      return cmdCheck(opts, ctx);
    case 'apply':
      return cmdApply(opts, ctx);
    case 'undo':
      return cmdUndo(opts, ctx);
    case 'history':
      return cmdHistory(opts, ctx);
    case 'status':
      return cmdStatus(opts, ctx);
    case 'config':
      return cmdConfig(opts, ctx);
    case 'audit':
      return cmdAudit(opts, ctx);
    case 'install-hook':
      return cmdInstallHook(opts, ctx, true);
    case 'uninstall-hook':
      return cmdInstallHook(opts, ctx, false);
    case 'hook':
      return cmdHook(ctx);
    case 'demo':
      if (opts.demo) throw new Error('use cc-tune demo without --demo');
      return cmdDemo(opts, ctx);
    default:
      throw new Error(`unknown command ${cmd}. Try cc-tune --help`);
  }
}
