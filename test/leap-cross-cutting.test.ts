import path from 'node:path';
import { registerLeap } from '../src/cli/register-leap.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { CATALOG, DEPDB, HOST, NOW } from './leap-support.js';

// T43: the generic cross-cutting tests C-01..C-10 (SPEC 0.9) for every F3 command.

const SOURCES = ['src/leap', 'src/commands/leap.ts', 'src/cli/register-leap.ts'];

// leap check: the fixture with a v1 lockfile and a .npmrc. secret-seed-service has no lockfile, so C-05 sees exit 2 there (allowed): the
// token tests of leap-check.test.ts (F3-A13, A28, A29) cover the seeds with a lockfile.
describeCrossCutting({
  name: 'nexus leap check',
  command: ['leap', 'check'],
  register: registerLeap,
  args: (dir) => [dir, '--catalog', CATALOG, '--depdb', DEPDB, '--leap-host', HOST, '--now', NOW],
  out: { flag: '--out', kind: 'file' },
  fixture: 'node14-lockfile-v1',
  okExits: [0, 1, 2],
  sourceFiles: SOURCES,
  // the report names the service directory (service.dirName); C-10 changes it on purpose
  normalize: (stdout, dir) => stdout.split(path.basename(dir)).join('<dirname>'),
});

describeCrossCutting({
  name: 'nexus leap validate-catalog',
  command: ['leap', 'validate-catalog'],
  register: registerLeap,
  // the catalog is the input, not a service directory: the directory the harness passes is only a place that must stay untouched
  args: () => [CATALOG],
  fixture: 'node14-lockfile-v1',
  okExits: [0],
  sourceFiles: SOURCES,
});

describeCrossCutting({
  name: 'nexus leap template',
  command: ['leap', 'template'],
  register: registerLeap,
  args: () => [],
  takesDir: false,
  fixture: 'node14-lockfile-v1',
  okExits: [0],
  sourceFiles: SOURCES,
  skip: { 'C-06': 'template opens no file at all (the spy would see zero reads; F3-A35 asserts that directly)' },
});
