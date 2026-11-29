/**
 * Automated Release Quality Gate (Phase 17).
 *
 * Verifies:
 *   1. Clean build, typecheck, and docs verification.
 *   2. npm pack tarball creation and contents hygiene (no test/fixtures/.env/.git leaks).
 *   3. SHA-256 checksum generation for the release tarball.
 *   4. Clean consumer verification (CLI executable + ESM MigrationEngine import + .d.ts presence).
 */
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve('.');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, cwd = root) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'nexus-release-gate-'));
try {
  run(npmCmd, ['run', 'build']);
  run(npmCmd, ['run', 'typecheck']);
  run(npmCmd, ['run', 'verify:docs']);

  const packOut = run(npmCmd, ['pack', '--pack-destination', tmpDir]).trim().split(/\r?\n/).pop();
  const tarballPath = path.join(tmpDir, packOut);
  const sha256 = createHash('sha256').update(readFileSync(tarballPath)).digest('hex');

  const entries = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean);

  const forbidden = entries.filter(
    (e) =>
      e.startsWith('package/test/') ||
      e.startsWith('package/fixtures/') ||
      e.includes('/.env') ||
      e.includes('/.git/'),
  );
  if (forbidden.length > 0) {
    throw new Error(`Forbidden files found in npm tarball: ${forbidden.slice(0, 5).join(', ')}`);
  }

  for (const required of [
    'package/dist/api/index.d.ts',
    'package/dist/cli/index.js',
    'package/README.md',
    'package/LICENSE',
    'package/CHANGELOG.md',
  ]) {
    if (!entries.includes(required)) {
      throw new Error(`Missing required file in npm tarball: ${required}`);
    }
  }

  // Unpack into isolated consumer dir and symlink workspace node_modules for offline verification
  const consumerDir = path.join(tmpDir, 'consumer');
  execFileSync('mkdir', ['-p', path.join(consumerDir, 'node_modules')]);
  execFileSync('tar', ['-xzf', tarballPath, '-C', consumerDir]);
  const pkgRoot = path.join(consumerDir, 'package');
  execSync(`ln -s "${path.join(root, 'node_modules')}" "${path.join(pkgRoot, 'node_modules')}"`);

  const versionOut = execFileSync(process.execPath, [path.join(pkgRoot, 'dist/cli/index.js'), '--version'], {
    encoding: 'utf8',
  }).trim();
  if (versionOut !== pkg.version) {
    throw new Error(`CLI --version "${versionOut}" !== package.json "${pkg.version}"`);
  }

  const esmScript = path.join(consumerDir, 'smoke.mjs');
  writeFileSync(
    esmScript,
    `import { MigrationEngine } from ${JSON.stringify(path.join(pkgRoot, 'dist/api/index.js'))};\n` +
      `const e = new MigrationEngine({ from: '18', to: '24' });\n` +
      `if (!e) process.exit(1);\n`,
    'utf8',
  );
  execFileSync(process.execPath, [esmScript], { encoding: 'utf8' });

  console.log(
    JSON.stringify(
      {
        ok: true,
        package: pkg.name,
        version: pkg.version,
        tarball: packOut,
        sha256,
        entryCount: entries.length,
        consumerChecks: { cliVersion: versionOut, esmImport: true, forbiddenFiles: 0 },
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
