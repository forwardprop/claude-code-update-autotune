#!/usr/bin/env node
// Stands in for the `claude` command in tests.
if (process.argv.includes('--version')) {
  process.stdout.write(`${process.env.FAKE_CLAUDE_VERSION || '3.0.2'} (Claude Code)\n`);
  process.exit(0);
}
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (process.env.FAKE_CLAUDE_PROMPT_FILE) require('node:fs').writeFileSync(process.env.FAKE_CLAUDE_PROMPT_FILE, input);
  process.stdout.write(JSON.stringify({ type: 'result', result: process.env.FAKE_CLAUDE_REPLY || '[]' }));
});
