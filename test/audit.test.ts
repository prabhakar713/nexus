import { describe, it, expect, afterEach } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { main } from '../src/cli/index.js';
import { redactArgs } from '../src/core/audit.js';
import { capture, makeDir } from './helpers.js';

const saved = process.env.NEXUS_AUDIT_LOG;

afterEach(() => {
  if (saved === undefined) delete process.env.NEXUS_AUDIT_LOG;
  else process.env.NEXUS_AUDIT_LOG = saved;
});

describe('audit log', () => {
  it('redacts flag values whose name contains token, password, secret or key', () => {
    const args = redactArgs(['info', '--token', 'synthetic-token-value', '--password=synthetic-password', '--api-key', 'synthetic-key-value', '--from', '18']);
    expect(args).toEqual(['info', '--token', '[redacted]', '--password=[redacted]', '--api-key', '[redacted]', '--from', '18']);
    expect(args.join(' ')).not.toContain('synthetic-token-value');
  });

  it('writes one JSON line per command and appends', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-audit-'));
    const log = path.join(dir, 'audit.log');
    process.env.NEXUS_AUDIT_LOG = log;
    const a = await capture(() => main(['node', 'nexus', 'info']));
    const b = await capture(() => main(['node', 'nexus', 'info']));
    expect(a.code).toBe(0);
    expect(a.out).toContain('NEXUS Migration Platform');
    const lines = readFileSync(log, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]) as { command: string; ts: string; user: string; cwd: string; nodeVersion: string; exitCode: number; durationMs: number; summary: unknown; args: string[] };
    const second = JSON.parse(lines[1]) as { command: string };
    expect(first.command).toBe('info');
    expect(second.command).toBe('info');
    expect(first.ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof first.user).toBe('string');
    expect(first.cwd.length).toBeGreaterThan(0);
    expect(first.nodeVersion).toMatch(/^v/);
    expect(first.exitCode).toBe(0);
    expect(typeof first.durationMs).toBe('number');
    expect(first.summary).toEqual({});
    expect(b.out).toContain('NEXUS Migration Platform');
  });

  it('redacts secrets and does not log source code', async () => {
    const secret = 'ONLY-IN-SOURCE-zz9';
    const dir = makeDir({ 'src/a.js': `const hidden = '${secret}';\n` });
    const log = path.join(tmpdir(), `nx-audit-${Date.now()}.log`);
    delete process.env.NEXUS_AUDIT_LOG;
    const info = await capture(() => main(['node', 'nexus', 'info', '--password', 'synthetic-password-value', '--audit-log', log]));
    expect(info.code).toBe(0);
    const det = await capture(() => main(['node', 'nexus', 'detect', dir, '--audit-log', log]));
    expect(det.code).toBe(0);
    const text = readFileSync(log, 'utf8');
    expect(text).toContain('[redacted]');
    expect(text).not.toContain('synthetic-password-value');
    expect(text).not.toContain(secret);
    const rows = text.trim().split('\n').map((line) => JSON.parse(line) as { summary: Record<string, unknown> });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(JSON.stringify(row.summary)).not.toContain(secret);
      expect(row.summary).not.toHaveProperty('patch');
    }
  });

  it.skipIf(process.platform === 'win32')('NEGATIVE: an unwritable path exits 2 before the command runs', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-ro-'));
    chmodSync(dir, 0o555);
    delete process.env.NEXUS_AUDIT_LOG;
    try {
      const cap = await capture(() => main(['node', 'nexus', 'info', '--audit-log', path.join(dir, 'audit.log')]));
      expect(cap.code).toBe(2);
      expect(cap.err).toMatch(/^nexus: /);
      expect(cap.out).not.toContain('NEXUS Migration Platform');
    } finally {
      chmodSync(dir, 0o755);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
