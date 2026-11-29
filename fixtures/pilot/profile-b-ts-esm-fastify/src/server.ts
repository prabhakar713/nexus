import fs from 'fs';
import path from 'path';

export function healthPayload() {
  return { ok: true, runtime: process.version };
}

export function hasConfig(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'package.json'));
}
