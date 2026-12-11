import readline from 'node:readline';

export function makeColors(enabled) {
  const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
  };
}

export function colorEnabled(stream, env = process.env) {
  if (env.NO_COLOR) return false;
  if (env.FORCE_COLOR) return true;
  return !!stream.isTTY;
}

function show(v) {
  return v === undefined ? '(unset)' : JSON.stringify(v);
}

// One line per change, like a diff: + added, - removed, ~ changed.
export function renderChange(change, before, c) {
  const { op, key, value } = change;
  if (op === 'set') {
    return before === undefined
      ? c.green(`+ ${key}: ${show(value)}`)
      : c.yellow(`~ ${key}: ${show(before)} → ${show(value)}`);
  }
  if (op === 'unset') return c.red(`- ${key}: ${show(before)}`);
  if (op === 'append') return c.green(`+ ${key}[]: ${show(value)}`);
  if (op === 'removeItem') return c.red(`- ${key}[]: ${show(value)}`);
  return `? ${key}`;
}

export function truncate(s, n = 160) {
  s = String(s);
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// Hook changes come from a cc-tune command, not a changelog line (version '-').
export function sourceText(source, n) {
  if (source.version === '-') return `asked for with: ${source.entry}`;
  return `changelog ${source.version}: "${truncate(source.entry, n)}"`;
}

export function renderSuggestion(s, c, { index } = {}) {
  const lines = [];
  const tag = index !== undefined ? c.bold(`[${index}]`) + ' ' : '';
  if (s.kind === 'change') {
    lines.push(`${tag}${renderChange(s.change, s.before, c)}  ${c.dim(`(${s.scope} settings)`)}`);
  } else {
    lines.push(`${tag}${c.bold(s.key)}  ${c.dim(`(${s.scope})`)}`);
  }
  if (s.reason) lines.push(`    ${s.reason}`);
  lines.push(c.dim(`    ${sourceText(s.source)}`));
  if (s.more && s.more.length) {
    lines.push(c.dim(`    + ${s.more.length} more note${s.more.length > 1 ? 's' : ''} about it (${s.more.map((m) => m.version).join(', ')})`));
  }
  for (const w of s.warnings || []) lines.push(`    ${c.red('! ' + w)}`);
  if (s.docs) lines.push(c.dim(`    ${s.docs}`));
  return lines.join('\n');
}

// Asks questions on the terminal, one line per answer. One reader for the whole
// run, so piped answers are not lost between questions. Answers '' on end of input.
export function makePrompter({ input = process.stdin, output = process.stderr } = {}) {
  const rl = readline.createInterface({ input, terminal: false });
  const lines = [];
  const waiting = [];
  let closed = false;
  rl.on('line', (line) => {
    if (waiting.length) waiting.shift()(line.trim());
    else lines.push(line.trim());
  });
  rl.on('close', () => {
    closed = true;
    while (waiting.length) waiting.shift()('');
  });
  return {
    ask(question) {
      output.write(question);
      if (lines.length) return Promise.resolve(lines.shift());
      if (closed) return Promise.resolve('');
      return new Promise((resolve) => waiting.push(resolve));
    },
    close() {
      rl.close();
    },
  };
}
