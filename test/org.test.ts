import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLI = path.resolve(import.meta.dirname, '..', 'dist', 'cli', 'index.js');
const FLEET_FIXTURE = path.resolve(import.meta.dirname, '..', '..', 'research', 'cross-repo', 'fixtures', 'fleet');
const SECRET_CANARY = 'FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E';

const dirs: string[] = [];
const mk = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-org-test-'));
  dirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function writeFleetCatalog(orgDir: string, rootBase = path.dirname(FLEET_FIXTURE)): void {
  const rel = (name: string) => path.join(rootBase, 'fleet', name);
  const catalogYaml = [
    'version: 1',
    'org:',
    '  name: fixture-bank',
    'services:',
    `  - name: common-utils`,
    `    kind: library`,
    `    tier: 2`,
    `    owner: { team: platform-libs }`,
    `    tags: [shared]`,
    `    repo: { path: ${JSON.stringify(rel('common-utils'))}, url: "https://git.bank.invalid/platform/common-utils.git" }`,
    `  - name: svc-payments`,
    `    kind: service`,
    `    tier: 1`,
    `    owner: { team: payments }`,
    `    tags: [payments, express]`,
    `    repo: { path: ${JSON.stringify(rel('svc-payments'))}, url: "https://git.bank.invalid/payments/svc-payments.git" }`,
    `  - name: svc-ledger`,
    `    kind: service`,
    `    tier: 2`,
    `    owner: { team: ledger }`,
    `    tags: [ledger]`,
    `    repo: { path: ${JSON.stringify(rel('svc-ledger'))}, url: "https://git.bank.invalid/ledger/svc-ledger.git" }`,
    `  - name: svc-notify`,
    `    kind: service`,
    `    tier: 3`,
    `    owner: { team: messaging }`,
    `    tags: [messaging]`,
    `    repo: { path: ${JSON.stringify(rel('svc-notify'))}, url: "https://git.bank.invalid/messaging/svc-notify.git" }`,
    '',
  ].join('\n');
  writeFileSync(path.join(orgDir, 'catalog.yaml'), catalogYaml);
  writeFileSync(path.join(orgDir, 'nexus.org.yaml'), [
    'version: 1',
    'org:',
    '  name: fixture-bank',
    '  internalScopes:',
    '    - "@bank/"',
    '    - "acme-"',
    '',
  ].join('\n'));
}

function walkTree(dir: string): string[] {
  const out: string[] = [];
  const fs = require('node:fs');
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkTree(p));
    else out.push(p);
  }
  return out;
}

describe('Step 9: Cross-repo nexus org (M080, M084)', () => {
  it.skipIf(!existsSync(FLEET_FIXTURE))('org init discovers services safely, refuses overwrite, and never leaks secrets', () => {
    const orgDir = mk();
    const initOut = execFileSync(process.execPath, [CLI, 'org', 'init', '--org', orgDir, '--root', FLEET_FIXTURE, '--scope', '@bank/'], { encoding: 'utf8' });
    const parsed = JSON.parse(initOut);
    expect(parsed.serviceCount).toBe(4);
    expect(initOut).not.toContain(SECRET_CANARY);

    // Draft catalog has tier: 0 which fails validate until human assigns tiers
    let validateDraftFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'org', 'validate', '--org', orgDir], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      validateDraftFailed = true;
    }
    expect(validateDraftFailed).toBe(true);

    // Second init refuses overwrite
    let secondInitFailed = false;
    try {
      execFileSync(process.execPath, [CLI, 'org', 'init', '--org', orgDir, '--root', FLEET_FIXTURE], { encoding: 'utf8', stdio: 'pipe' });
    } catch {
      secondInitFailed = true;
    }
    expect(secondInitFailed).toBe(true);
  });

  it.skipIf(!existsSync(FLEET_FIXTURE))('scans fleet fixtures, verifies chain, builds graph, blast radius, and priority order', () => {
    const orgDir = mk();
    writeFleetCatalog(orgDir);

    const val = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'validate', '--org', orgDir], { encoding: 'utf8' }));
    expect(val.ok).toBe(true);

    const scan = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'scan', '--org', orgDir, '--level', 'standard', '--now', '2026-11-28T12:00:00Z'], { encoding: 'utf8' }));
    expect(scan.scanned).toBe(4);

    // Verify S7 canary secret absent from EVERY written org file!
    for (const f of walkTree(orgDir)) {
      expect(readFileSync(f, 'utf8'), f).not.toContain(SECRET_CANARY);
    }

    // Graph matches EXPECTED §2
    const graph = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'graph', '--org', orgDir], { encoding: 'utf8' }));
    expect(graph.edges.length).toBe(3);
    expect(graph.unresolved.some((u: any) => u.consumer === 'svc-notify' && u.package === '@bank/legacy-sdk' && u.reason === 'publisher-not-in-catalog')).toBe(true);

    // Blast radius of @bank/common-utils
    const blast = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'blast', '@bank/common-utils', '--org', orgDir], { encoding: 'utf8' }));
    expect(blast.directConsumers.sort()).toEqual(['svc-ledger', 'svc-notify', 'svc-payments']);
    expect(blast.transitiveDependents.sort()).toEqual(['svc-ledger', 'svc-notify', 'svc-payments']);

    // Plan queue matches EXPECTED §2 [D]: common-utils, svc-notify, svc-ledger, svc-payments + raise-floor milestone
    const plan = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'plan', '--org', orgDir, '--now', '2026-11-28T12:00:00Z'], { encoding: 'utf8' }));
    const serviceQueue = plan.queue.filter((q: any) => q.phase !== 'raise-floor').map((q: any) => q.service);
    expect(serviceQueue).toEqual(['common-utils', 'svc-notify', 'svc-ledger', 'svc-payments']);
    expect(plan.queue.some((q: any) => q.service === 'common-utils' && q.phase === 'raise-floor')).toBe(true);

    // Hash-chained org audit verification
    const verify = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'verify', '--org', orgDir], { encoding: 'utf8' }));
    expect(verify.ok).toBe(true);
    expect(verify.entries).toBeGreaterThanOrEqual(2);
  });

  it.skipIf(!existsSync(FLEET_FIXTURE))('floor check catches SD-1 (.at) and SD-2 (Object.hasOwn) for common-utils and respects local bindings (O-L07)', () => {
    const orgDir = mk();
    writeFleetCatalog(orgDir);
    execFileSync(process.execPath, [CLI, 'org', 'scan', '--org', orgDir, '--level', 'standard'], { encoding: 'utf8' });

    let exitCode = 0;
    let floorJson: any;
    try {
      const out = execFileSync(process.execPath, [CLI, 'org', 'floor', '@bank/common-utils', '--org', orgDir], { encoding: 'utf8', stdio: 'pipe' });
      floorJson = JSON.parse(out);
    } catch (e: any) {
      exitCode = e.status;
      floorJson = JSON.parse(e.stdout.toString());
    }
    expect(exitCode).toBe(1);
    expect(floorJson.oldestConsumer).toEqual({ service: 'svc-payments', major: 14 });
    expect(floorJson.findings.some((f: any) => f.id === 'BK-001' && f.file === 'src/lists.js' && f.line === 5)).toBe(true);
    expect(floorJson.findings.some((f: any) => f.id === 'BK-002' && f.file === 'src/lists.js' && f.line === 9)).toBe(true);
    expect(floorJson.verdict).toBe('REFUSE-AS-PATCH-OR-RELEASE-MAJOR');

    // Proposed >=24 adds FLOOR-ENGINES
    let propJson: any;
    try {
      execFileSync(process.execPath, [CLI, 'org', 'floor', '@bank/common-utils', '--org', orgDir, '--proposed-engines', '>=24'], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e: any) {
      propJson = JSON.parse(e.stdout.toString());
    }
    expect(propJson.findings.some((f: any) => f.id === 'FLOOR-ENGINES')).toBe(true);

    // O-L07 binding-aware: local function `at()` is NOT flagged
    const repoRoot = mk();
    const org2 = mk();
    mkdirSync(path.join(repoRoot, 'lib', 'src'), { recursive: true });
    mkdirSync(path.join(repoRoot, 'consumer'), { recursive: true });
    writeFileSync(path.join(repoRoot, 'lib', 'package.json'), JSON.stringify({ name: '@bank/safe-lib', version: '1.0.0', engines: { node: '>=14' } }));
    writeFileSync(path.join(repoRoot, 'lib', 'src', 'index.js'), 'function at(arr, idx) { return arr[idx]; }\nexports.pick = (a) => at(a, -1);\n');
    writeFileSync(path.join(repoRoot, 'consumer', 'package.json'), JSON.stringify({ name: 'c1', version: '1.0.0', engines: { node: '14' }, dependencies: { '@bank/safe-lib': '^1.0.0' } }));
    writeFileSync(path.join(org2, 'nexus.org.yaml'), 'version: 1\norg:\n  name: b\n  internalScopes: ["@bank/"]\n');
    writeFileSync(path.join(org2, 'catalog.yaml'), [
      'version: 1',
      'org: { name: b }',
      'services:',
      `  - { name: safe-lib, kind: library, tier: 2, owner: { team: libs }, repo: { path: ${JSON.stringify(path.join(repoRoot, 'lib'))} } }`,
      `  - { name: c1, kind: service, tier: 1, owner: { team: app }, repo: { path: ${JSON.stringify(path.join(repoRoot, 'consumer'))} } }`,
    ].join('\n'));
    execFileSync(process.execPath, [CLI, 'org', 'scan', '--org', org2, '--level', 'standard'], { encoding: 'utf8' });
    const okFloor = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'floor', '@bank/safe-lib', '--org', org2], { encoding: 'utf8' }));
    expect(okFloor.findings).toEqual([]);
    expect(okFloor.verdict).toBe('OK');
  });

  it.skipIf(!existsSync(FLEET_FIXTURE))('contracts catches the 4 EXPECTED §4 mismatches cleanly and query/sbom work over org store', () => {
    const orgDir = mk();
    writeFleetCatalog(orgDir);
    execFileSync(process.execPath, [CLI, 'org', 'scan', '--org', orgDir, '--level', 'standard'], { encoding: 'utf8' });

    const contracts = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'contracts', '--org', orgDir], { encoding: 'utf8' }));
    const summary = contracts.mismatches.map((m: any) => `${m.kind}:${m.service}:${m.method} ${m.route}`);
    expect(summary).toEqual([
      'call-without-provider:svc-ledger:GET /v1/payments/{}/status',
      'call-without-provider:svc-ledger:POST /v1/refunds',
      'code-not-in-spec:svc-payments:DELETE /v1/payments/{}',
      'spec-not-in-code:svc-payments:POST /v1/payments/{}/capture',
    ]);
    expect(contracts.hazards.length).toBeGreaterThanOrEqual(2);

    // Query: --uses @bank/common-utils@<2.1.0 --at locked returns ONLY svc-payments
    const q = JSON.parse(execFileSync(process.execPath, [CLI, 'org', 'query', 'services', '--org', orgDir, '--uses', '@bank/common-utils@<2.1.0', '--at', 'locked'], { encoding: 'utf8' }));
    expect(q.results.map((r: any) => r.service)).toEqual(['svc-payments']);

    // Merged CycloneDX 1.5 SBOM
    const sbomPath = path.join(orgDir, 'org-sbom.json');
    execFileSync(process.execPath, [CLI, 'org', 'sbom', '--org', orgDir, '--out', sbomPath], { encoding: 'utf8' });
    const bom = JSON.parse(readFileSync(sbomPath, 'utf8'));
    expect(bom.bomFormat).toBe('CycloneDX');
    expect(bom.specVersion).toBe('1.5');
    expect(bom.components.some((c: any) => c['bom-ref'] === 'svc:svc-ledger')).toBe(true);
    expect(Array.isArray(bom.dependencies)).toBe(true);
  });

  it('detects dependency cycle in org order (exit 2 ORG_CYCLE)', () => {
    const repoRoot = mk();
    const orgDir = mk();
    mkdirSync(path.join(repoRoot, 'a'), { recursive: true });
    mkdirSync(path.join(repoRoot, 'b'), { recursive: true });
    writeFileSync(path.join(repoRoot, 'a', 'package.json'), JSON.stringify({ name: '@bank/a', version: '1.0.0', engines: { node: '18' }, dependencies: { '@bank/b': '^1.0.0' } }));
    writeFileSync(path.join(repoRoot, 'b', 'package.json'), JSON.stringify({ name: '@bank/b', version: '1.0.0', engines: { node: '18' }, dependencies: { '@bank/a': '^1.0.0' } }));
    writeFileSync(path.join(orgDir, 'nexus.org.yaml'), 'version: 1\norg:\n  name: cyc\n  internalScopes: ["@bank/"]\n');
    writeFileSync(path.join(orgDir, 'catalog.yaml'), [
      'version: 1',
      'org: { name: cyc }',
      'services:',
      `  - { name: a, kind: library, tier: 2, owner: { team: t }, repo: { path: ${JSON.stringify(path.join(repoRoot, 'a'))} } }`,
      `  - { name: b, kind: library, tier: 2, owner: { team: t }, repo: { path: ${JSON.stringify(path.join(repoRoot, 'b'))} } }`,
    ].join('\n'));
    execFileSync(process.execPath, [CLI, 'org', 'scan', '--org', orgDir, '--level', 'light'], { encoding: 'utf8' });

    let code = 0;
    let errText = '';
    try {
      execFileSync(process.execPath, [CLI, 'org', 'order', '--org', orgDir], { encoding: 'utf8', stdio: 'pipe' });
    } catch (e: any) {
      code = e.status;
      errText = e.stderr.toString();
    }
    expect(code).toBe(2);
    expect(errText).toMatch(/ORG_CYCLE|cycle/i);
  });
});
