import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function sha256(text) {
  return crypto.createHash('sha256').update(text ?? '').digest('hex');
}

export function readTextOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export function readJsonOrNull(file) {
  const text = readTextOrNull(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch (err) {
    const e = new Error(`${file} is not valid JSON (${err.message}). cc-tune will not touch it.`);
    e.code = 'EBADJSON';
    throw e;
  }
}

// Write through a temp file and rename, so a crash never leaves half a file.
export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.cc-tune-${process.pid}-${Date.now()}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function writeJson(file, value) {
  writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}
