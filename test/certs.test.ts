import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { inventoryCerts } from '../src/commands/certs.js';
import { makeDir } from './helpers.js';

function hasOpenssl(): boolean {
  return spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;
}

function openssl(dir: string, args: string[]): void {
  const r = spawnSync('openssl', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || 'openssl failed');
}

describe('certs', () => {
  it.skipIf(!hasOpenssl())('reports RSA 1024 as weak, RSA 2048 and prime256v1 as ok, and does not print PEM or names', async () => {
    const dir = makeDir({});
    openssl(dir, ['req', '-x509', '-newkey', 'rsa:1024', '-keyout', 'weak-key.pem', '-out', 'weak.crt', '-days', '30', '-nodes', '-subj', '/CN=SyntheticWeak']);
    openssl(dir, ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', 'ok-key.pem', '-out', 'ok.crt', '-days', '30', '-nodes', '-subj', '/CN=SyntheticOk']);
    openssl(dir, ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-keyout', 'ec-key.pem', '-out', 'ec.cer', '-days', '30', '-nodes', '-subj', '/CN=SyntheticEc']);
    writeFileSync(path.join(dir, 'store.p12'), 'P12-MARKER-SHOULD-NOT-APPEAR');
    writeFileSync(path.join(dir, 'store.jks'), 'JKS-MARKER-SHOULD-NOT-APPEAR');
    const report = await inventoryCerts(dir);
    const weak = report.certificates.find((c) => c.file === 'weak.crt');
    const ok = report.certificates.find((c) => c.file === 'ok.crt');
    const ec = report.certificates.find((c) => c.file === 'ec.cer');
    expect(weak).toMatchObject({ index: 0, keyType: 'rsa', bits: 1024, weak: true });
    expect(ok).toMatchObject({ index: 0, keyType: 'rsa', bits: 2048, weak: false });
    expect(ec).toMatchObject({ keyType: 'ec', bits: 256, weak: false });
    expect(weak?.validTo).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(report.privateKeys.map((k) => k.file).sort()).toEqual(['ec-key.pem', 'ok-key.pem', 'weak-key.pem']);
    expect(report.privateKeys.every((k) => k.kind === 'private-key-present')).toBe(true);
    expect(report.cannotInspect.map((c) => c.file).sort()).toEqual(['store.jks', 'store.p12']);
    const text = JSON.stringify(report);
    expect(text).not.toContain('-----BEGIN');
    expect(text).not.toContain('SyntheticWeak');
    expect(text).not.toContain('SyntheticOk');
    expect(text).not.toContain('SyntheticEc');
    expect(text).not.toContain('P12-MARKER-SHOULD-NOT-APPEAR');
    expect(text).not.toContain('JKS-MARKER-SHOULD-NOT-APPEAR');
  });

  it('NEGATIVE: a file that only contains the words PRIVATE KEY is not parsed', async () => {
    const dir = makeDir({ 'keys/local.pem': '-----BEGIN PRIVATE KEY-----\nNOT-A-REAL-KEY-MARKER\n-----END PRIVATE KEY-----\n' });
    const report = await inventoryCerts(dir);
    expect(report.certificates).toEqual([]);
    expect(report.privateKeys).toEqual([{ file: 'keys/local.pem', kind: 'private-key-present' }]);
    expect(JSON.stringify(report)).not.toContain('NOT-A-REAL-KEY-MARKER');
  });
});
