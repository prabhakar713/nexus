import { describe, it, expect, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEvidencePack, verifyEvidencePack } from '../src/enterprise/evidence-pack.js';
import { verifyDifferentialEquivalence } from '../src/runtime/differential.js';
import { ALL_RULES } from '../src/detect/rules.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 7 Auditor Evidence Pack, Differential Equivalence & Rule Provenance', () => {
  it('createEvidencePack + verifyEvidencePack produce signed SHA-256 bundles and detect tampering', async () => {
    const projectDir = mkdtempSync(path.join(tmpdir(), 'nexus-p7-proj-'));
    const outDir = mkdtempSync(path.join(tmpdir(), 'nexus-p7-pack-'));
    temps.push(projectDir, outDir);

    writeFileSync(path.join(projectDir, 'package.json'), JSON.stringify({ name: 'p7-svc', version: '1.0.0' }));
    writeFileSync(path.join(projectDir, 'index.js'), 'const b = new Buffer("x");\n');

    const secret = 'evidence-pack-signing-secret-32chars';
    const { manifestPath, manifest } = await createEvidencePack(projectDir, outDir, {
      from: 18,
      to: 24,
      signingSecret: secret,
    });

    expect(existsSync(manifestPath)).toBe(true);
    expect(manifest.hmacSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files.some((f) => f.file === 'report.json')).toBe(true);
    expect(manifest.files.some((f) => f.file === 'module-graph.mmd')).toBe(true);

    const ok = verifyEvidencePack(outDir, secret);
    expect(ok.valid).toBe(true);
    expect(ok.signatureVerified).toBe(true);

    const wrongSig = verifyEvidencePack(outDir, 'wrong-secret-00000000000000000000');
    expect(wrongSig.valid).toBe(false);
    expect(wrongSig.signatureVerified).toBe(false);

    // Tamper with module-graph.mmd
    writeFileSync(path.join(outDir, 'module-graph.mmd'), 'flowchart TD\n  TAMPERED\n');
    const tampered = verifyEvidencePack(outDir, secret);
    expect(tampered.valid).toBe(false);
    expect(tampered.errors.some((e) => e.includes('Checksum mismatch'))).toBe(true);
  });

  it('verifyDifferentialEquivalence verifies SAFE rewrite semantic equivalence', () => {
    const rep = verifyDifferentialEquivalence();
    expect(rep.allPassed).toBe(true);
    expect(rep.failed).toBe(0);
    expect(rep.total).toBeGreaterThanOrEqual(4);
  });

  it('ALL_RULES exposes machine-readable provenance fields', () => {
    expect(ALL_RULES.length).toBeGreaterThan(20);
    for (const r of ALL_RULES.slice(0, 10)) {
      expect(typeof r.id).toBe('string');
      expect(typeof r.sinceMajor).toBe('number');
      expect(typeof r.source).toBe('string');
      expect(Array.isArray(r.limitations)).toBe(true);
    }
  });
});
