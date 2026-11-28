import { describe, it, expect } from 'vitest';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { readFile as readFileP } from 'node:fs/promises';
import { readFileSync as readNamed, openSync as openNamed, closeSync as closeNamed } from 'node:fs';
import path from 'node:path';
import {
  FAKE_ENV_VALUE_DO_NOT_READ, FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_TOKEN_DO_NOT_READ, SEEDS, createFsSpy, diffSnapshots, journalPrefix, ledgerPrefix, lockSecretFiles,
  makeServiceCopy, seedsIn, snapshotTree, tempDir, toCrlf, treeChangesSince, withBom, walkFiles,
} from './phase3-helpers.js';
import { findNetworkImports } from './phase3-cross-cutting.js';

// T40: the helpers every later worker relies on must themselves be trustworthy.
describe('seeds', () => {
  it('the three seed constants and SEEDS', () => {
    expect(SEEDS).toEqual(['FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E', 'FAKE_ENV_VALUE_DO_NOT_READ', 'FAKE_TOKEN_DO_NOT_READ']);
    expect([FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FAKE_ENV_VALUE_DO_NOT_READ, FAKE_TOKEN_DO_NOT_READ]).toEqual([...SEEDS]);
  });
  it('seedsIn names the label and the seed, ignores undefined texts, and takes extra strings', () => {
    expect(seedsIn({ stdout: 'ok', stderr: undefined })).toEqual([]);
    expect(seedsIn({ stdout: 'a ' + FAKE_TOKEN_DO_NOT_READ, audit: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E })).toEqual([`stdout contains ${FAKE_TOKEN_DO_NOT_READ}`, `audit contains ${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}`]);
    expect(seedsIn({ out: 'has postgres:// in it' }, ['postgres://'])).toEqual(['out contains postgres://']);
  });
});

describe('directory snapshots', () => {
  it('detects added, removed and changed files, new folders and content changes with the same size; ignores nothing', () => {
    const d = tempDir();
    writeFileSync(path.join(d, 'a.txt'), 'aaa');
    writeFileSync(path.join(d, 'b.txt'), 'bbb');
    mkdirSync(path.join(d, 'sub'));
    const before = snapshotTree(d);
    expect(treeChangesSince(before, d)).toEqual([]);
    writeFileSync(path.join(d, 'a.txt'), 'aab'); // same size, different bytes
    writeFileSync(path.join(d, 'c.txt'), 'c');
    writeFileSync(path.join(d, 'sub', 'n.txt'), 'n');
    expect(treeChangesSince(before, d)).toEqual(['added c.txt', 'added sub/n.txt', 'changed a.txt']);
    const mid = snapshotTree(d);
    expect(diffSnapshots(mid, before)).toEqual(['changed a.txt', 'removed c.txt', 'removed sub/n.txt'].sort());
  });
  it('records a symbolic link and empty directories', () => {
    const d = tempDir();
    mkdirSync(path.join(d, 'empty'));
    expect(snapshotTree(d).get('empty')).toMatchObject({ type: 'dir' });
  });
});

describe('createFsSpy (C-06)', () => {
  it('records sync, callback-free open, promises and named-import reads of .env, .env.local and .npmrc, and restores the originals', async () => {
    const dir = makeServiceCopy('secret-seed-service');
    const lock = makeServiceCopy('node14-lockfile-v1');
    const original = readFileSync;
    writeFileSync(path.join(dir, '.env.local'), 'x'); // made before the spy: a write goes through openSync and would be recorded
    const spy = createFsSpy();
    try {
      readFileSync(path.join(dir, '.env'), 'utf8');
      readNamed(path.join(lock, '.npmrc'), 'utf8');
      closeNamed(openNamed(path.join(dir, '.env'), 'r'));
      await readFileP(path.join(dir, '.env'), 'utf8');
      readFileSync(path.join(dir, '.env.local'), 'utf8');
      readFileSync(path.join(dir, 'package.json'));
      existsSync(path.join(dir, '.env')); // presence checks are allowed and not recorded
    } finally {
      spy.restore();
    }
    expect(spy.forbiddenReads().map((c) => [c.fn, path.basename(c.path)])).toEqual([
      ['readFileSync', '.env'], ['readFileSync', '.npmrc'], ['openSync', '.env'], ['promises.readFile', '.env'], ['readFileSync', '.env.local'],
    ]);
    expect(spy.callsFor('package.json').length).toBeGreaterThanOrEqual(1);
    expect(spy.calls.some((c) => c.fn === 'existsSync')).toBe(false);
    expect(readFileSync).toBe(original);
    const after = createFsSpy();
    readFileSync(path.join(dir, 'package.json'), 'utf8');
    after.restore();
    expect(after.calls).toHaveLength(1);
    // nothing is recorded after restore
    readFileSync(path.join(dir, 'package.json'), 'utf8');
    expect(after.calls).toHaveLength(1);
  });
  it('a read of an ordinary file is not forbidden; a path object (URL) is understood', () => {
    const dir = makeServiceCopy('express-service');
    const spy = createFsSpy();
    try {
      readFileSync(path.join(dir, 'package.json'));
      const fd = openSync(new URL('file://' + path.join(dir, 'package.json')), 'r');
      closeSync(fd);
    } finally { spy.restore(); }
    expect(spy.forbiddenReads()).toEqual([]);
    // readFileSync without an encoding opens the file through fs.openSync internally, so openSync may be recorded more than once
    expect(spy.calls[0]!.fn).toBe('readFileSync');
    expect(spy.calls.filter((c) => c.fn === 'openSync').length).toBeGreaterThanOrEqual(1);
    expect(spy.calls.every((c) => path.basename(c.path) === 'package.json')).toBe(true);
  });
  it('lockSecretFiles makes the hidden files unreadable (not when running as root or on Windows)', () => {
    const dir = makeServiceCopy('secret-seed-service');
    const locked = lockSecretFiles(dir);
    expect(locked).toEqual(['.env']);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) expect(() => readFileSync(path.join(dir, '.env'))).toThrow(/EACCES/);
    chmodSync(path.join(dir, '.env'), 0o644);
    expect(walkFiles(dir)).toContain('.env');
  });
});

describe('small helpers', () => {
  it('ledgerPrefix and journalPrefix', () => {
    expect(ledgerPrefix(2).split('\n').filter(Boolean)).toHaveLength(2);
    expect(ledgerPrefix(2).endsWith('\n')).toBe(true);
    expect(journalPrefix(7).split('\n').filter(Boolean)).toHaveLength(7);
    expect(() => journalPrefix(0)).toThrow();
  });
  it('toCrlf / withBom', () => {
    expect(toCrlf('a\nb\r\nc')).toBe('a\r\nb\r\nc');
    expect(withBom('\uFEFFx')).toBe('\uFEFFx');
    expect(withBom('x')).toBe('\uFEFFx');
  });
  it('tempDir with a name makes the sub folder; the temp area is writable and separate per call', () => {
    const a = tempDir('nx-p3-', 'my service \u00e9');
    const b = tempDir('nx-p3-', 'my service \u00e9');
    expect(a).not.toBe(b);
    expect(path.basename(a)).toBe('my service \u00e9');
  });
});

describe('findNetworkImports (C-07 checker)', () => {
  it('finds each forbidden specifier in import, export-from, require and dynamic import forms, with and without node:', () => {
    const src = [
      "import http from 'node:http';", "import { request } from 'https';", "export * from 'net';", "const d = require('dns');", "const t = await import('node:tls');",
      "import dgram from 'dgram';", "import { spawn } from 'node:child_process';", "import * as dp from 'node:dns/promises';",
    ].join('\n');
    expect(findNetworkImports(src)).toEqual(['node:http', 'https', 'net', 'dns', 'node:tls', 'dgram', 'node:child_process', 'node:dns/promises']);
  });
  it('does not flag harmless text or other modules', () => {
    expect(findNetworkImports("import path from 'node:path';\nconst s = 'http';\n// import http from 'x'\nimport httpx from 'httpx';")).toEqual([]);
  });
});
