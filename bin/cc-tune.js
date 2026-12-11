#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
  (code) => process.exit(code ?? 0),
  (err) => {
    process.stderr.write(`cc-tune: ${err && err.message ? err.message : err}\n`);
    if (process.env.CC_TUNE_DEBUG) process.stderr.write(`${err && err.stack}\n`);
    process.exit(1);
  }
);
