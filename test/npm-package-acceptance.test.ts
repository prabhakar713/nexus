import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MigrationEngine } from '../src/api/index.js';
import { loadProjectConfigAsync } from '../src/enterprise/project-config.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(repoRoot, 'dist', 'cli', 'index.js');

describe('enbd-nexus npm package acceptance (CLI, MigrationEngine, config, rollback)', () => {
  it('supports CLI --help, analyze, migrate --dry-run, migrate --write, report, and MigrationEngine + rollback', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'enbd-nexus-acc-'));
    const outDir = mkdtempSync(path.join(tmpdir(), 'enbd-nexus-out-'));
    temps.push(dir, outDir);

    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'sample-app', version: '1.0.0', type: 'module', engines: { node: '>=18' } }, null, 2),
    );
    writeFileSync(
      path.join(dir, 'nexus.config.mjs'),
      'export default { schema: 1, sourceMajor: 18, targetMajor: 24, typeAware: false };\n',
    );
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(
      path.join(dir, 'src', 'index.js'),
      "import util from 'node:util';\nexport const check = (v) => util.isArray(v);\n",
    );
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A']);
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init']);

    // 1. CLI --help
    const help = spawnSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('analyze');
    expect(help.stdout).toContain('migrate');

    // 2. Config loading (.mjs)
    const loaded = await loadProjectConfigAsync(dir);
    expect(loaded.file).toMatch(/nexus\.config\.mjs$/);
    expect(loaded.config.sourceMajor).toBe(18);

    // 3. CLI analyze (read-only)
    const analyze = spawnSync(process.execPath, [cliPath, 'analyze', dir, '--from', '18', '--to', '24', '--json'], { encoding: 'utf8' });
    expect(analyze.status).toBe(0);
    const analyzeJson = JSON.parse(analyze.stdout);
    expect(analyzeJson.detect.findings.some((f: { ruleId: string }) => f.ruleId === 'NX-R009')).toBe(true);

    // 4. MigrationEngine dry-run
    const engine = new MigrationEngine({ from: '18', to: '24' });
    const dry = await engine.migrate(dir, { dryRun: true });
    expect(dry.totalEdits).toBeGreaterThanOrEqual(1);
    expect(readFileSync(path.join(dir, 'src', 'index.js'), 'utf8')).toContain('util.isArray');

    // 5. CLI migrate --write + rollback manifest + rollback restore
    const beforeBuf = readFileSync(path.join(dir, 'src', 'index.js'));
    const mig = spawnSync(process.execPath, [cliPath, 'migrate', dir, '--config', 'nexus.config.mjs', '--write', '--json'], { encoding: 'utf8' });
    expect(mig.status).toBe(0);
    const afterBuf = readFileSync(path.join(dir, 'src', 'index.js'));
    expect(afterBuf.toString('utf8')).toContain('Array.isArray');

    const { manifestPath } = createRollbackManifest(
      'acc-1',
      dir,
      [{ rel: 'src/index.js', before: beforeBuf, after: afterBuf }],
      outDir,
    );
    const rb = executeRollback(manifestPath, { dryRun: false, force: true, projectDir: dir });
    expect(rb.restored).toContain('src/index.js');
    expect(readFileSync(path.join(dir, 'src', 'index.js'), 'utf8')).toContain('util.isArray');

    // 6. Report generation outside repo
    const rep = spawnSync(process.execPath, [cliPath, 'report', dir, '--from', '18', '--to', '24', '--out', outDir, '--format', 'json'], { encoding: 'utf8' });
    expect(rep.status).toBe(0);
    expect(existsSync(path.join(outDir, 'report.json'))).toBe(true);
  }, 30000);
});
