// SYNTHETIC FIXTURE. Not real code.
import fs from 'node:fs';

export function canExec(p) {
  try { fs.accessSync(p, fs.X_OK); return true; } catch { return false; }
}

export function listNames(dir) {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).map((d) => d.path);
}

export function wipe(fd, cb) {
  fs.truncate(fd, 0, cb);
}
