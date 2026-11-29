// Single command that proves the repository is healthy. Run it after every task.
// Do not report a task as done unless this prints "VERIFY PASSED". Works on Linux, macOS and Windows.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, cpSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const win = process.platform === 'win32';

const fail = (m) => { console.error('\nVERIFY FAILED: ' + m); process.exit(1); };
const step = (m) => console.log('\n== ' + m);

/** Run npm (needs a shell on Windows because npm is npm.cmd). Arguments here are fixed words, never paths. */
function npm(...args) {
  const r = spawnSync('npm', args, { stdio: 'inherit', shell: win });
  if (r.status !== 0) fail(`npm ${args.join(' ')} exited with ${r.status}`);
}
/** Run the built CLI. Returns { status, out }. No shell, so paths with spaces are safe. */
function cli(...args) {
  const r = spawnSync(process.execPath, ['dist/cli/index.js', ...args], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')}: ${r.stderr}`);
}
function json(res, label) {
  if (res.status !== 0 && res.status !== 1) fail(`${label} exited with ${res.status}: ${res.err}`);
  try { return JSON.parse(res.out); } catch { return fail(`${label} did not print JSON`); }
}
function assert(cond, label) { if (!cond) fail('assertion failed: ' + label); }

const need = [22, 12, 0];
const have = process.versions.node.split('.').map(Number);
const older = have[0] < need[0] || (have[0] === need[0] && (have[1] < need[1] || (have[1] === need[1] && have[2] < need[2])));
if (older) fail(`Node ${process.versions.node} is older than required ${need.join('.')}`);
console.log(`node ${process.versions.node} on ${process.platform}`);

const offline = process.argv.includes('--offline');
if (offline) {
  step('install (skipped: --offline)');
} else {
  step('install'); npm('ci', '--no-audit', '--no-fund');
}
step('build'); npm('run', 'build');
step('typecheck'); npm('run', 'typecheck');
step('unit tests'); npm('test');

step('CLI smoke tests');
const FIX = 'fixtures/sample-service';
assert(cli('info').out.includes('NEXUS Migration Platform'), 'info prints banner');
const scan = json(cli('scan', FIX), 'scan');
assert(scan.nodeVersions.length === 3 && scan.ci.length === 1 && scan.processManagers.length === 1 && scan.nativeHints.includes('bcrypt') && scan.warnings.length === 0, 'scan of fixture');
const det = json(cli('detect', FIX), 'detect');
assert(det.countsBySeverity['must-fix'] === 2 && det.findings.length === 6, 'detect of fixture: 2 must-fix, 6 findings (5 in source, 1 Dockerfile alpine note, T27)');
assert(det.verdict === 'FINDINGS' && det.findings.every((f) => ['SAFE', 'REVIEW', 'UNPROVEN'].includes(f.confidence)) && Array.isArray(det.files), 'detect labels every finding and reports verdict and per-file status');
assert(cli('detect', FIX, '--fail-on', 'must-fix').status === 1, '--fail-on must-fix exits 1');
assert(cli('detect', FIX, '--fail-on', 'bogus').status === 2, '--fail-on with a bad value exits 2');
const plan = json(cli('plan', '--from', '18', '--to', '24'), 'plan');
assert(plan.majorsEvaluated.length === 6 && plan.majorsWithoutEntries.length === 0 && plan.upgrade.supported === true, 'plan 18 to 24');
for (const from of [14, 16, 20, 22]) {
  const p = json(cli('plan', '--from', String(from), '--to', '24'), 'plan ' + from);
  assert(p.upgrade && p.upgrade.supported === true, from + ' to 24 supported');
}
assert(json(cli('recipes'), 'recipes').some((r) => r.id === 'nexus.util-is-array'), 'recipes lists util-is-array');

step('recipe run: dry run leaves files unchanged; write needs a clean git tree');
const tmp = mkdtempSync(path.join(tmpdir(), 'nexus-verify-'));
try {
  cpSync(FIX, tmp, { recursive: true });
  const target = path.join(tmp, 'src', 'index.js');
  const before = readFileSync(target, 'utf8');
  const dry = json(cli('run', tmp, '--recipe', 'nexus.util-is-array'), 'run dry');
  assert(dry.mode === 'dry-run' && dry.totalEdits === 2, 'dry run reports 2 edits');
  assert(readFileSync(target, 'utf8') === before, 'dry run did not modify files');
  assert(cli('run', tmp, '--recipe', 'nexus.util-is-array', '--write').status === 2, 'write refuses outside a git repository');
  git(tmp, 'init', '-q'); git(tmp, 'add', '-A'); git(tmp, 'commit', '-q', '-m', 'init');
  const wr = json(cli('run', tmp, '--recipe', 'nexus.util-is-array', '--write'), 'run write');
  assert(wr.mode === 'write' && wr.totalEdits === 2, 'write applies 2 edits');
  assert(readFileSync(target, 'utf8').includes('Array.isArray(v)'), 'file was rewritten');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
step('plan --project, --check, plan then apply, report tables, study');
{
  const proj = json(cli('plan', '--project', FIX), 'plan --project');
  assert(proj.status === 'ok' && proj.rungs.length > 0 && proj.rungs.at(-1).major === 24 && proj.current >= 14, 'plan --project on the fixture reads its Node version and builds rungs to 24');
  const work = mkdtempSync(path.join(tmpdir(), 'nexus-verify-apply-'));
  const ev = mkdtempSync(path.join(tmpdir(), 'nexus-verify-ev-'));
  try {
    cpSync(FIX, work, { recursive: true });
    git(work, 'init', '-q'); git(work, 'add', '-A'); git(work, 'commit', '-q', '-m', 'init');
    const target = path.join(work, 'src', 'index.js');
    const before = readFileSync(target, 'utf8');
    const chk = cli('run', work, '--recipe', 'nexus.util-is-array', '--check');
    assert(chk.status === 1 && JSON.parse(chk.out).check.wouldChange === true, 'run --check exits 1 when edits would be made');
    assert(readFileSync(target, 'utf8') === before, '--check wrote nothing');
    const planFile = path.join(ev, 'plan.json');
    const made = json(cli('run', work, '--recipe', 'nexus.util-is-array', '--plan-out', planFile), 'run --plan-out');
    assert(made.plan && made.totalEdits === 2 && readFileSync(planFile, 'utf8').includes('beforeSha256'), 'plan-out writes a plan with hashes');
    assert(readFileSync(target, 'utf8') === before, '--plan-out wrote no source');
    const applied = json(cli('apply', work, '--plan', planFile), 'apply');
    assert(applied.totalEdits === 2 && readFileSync(target, 'utf8').includes('Array.isArray(v)'), 'apply wrote the planned edits');
    assert(cli('apply', work, '--plan', planFile).status === 2, 'apply refuses once the tree is dirty (a plan is single use)');
    assert(cli('run', work, '--recipe', 'nexus.util-is-array', '--check').status === 0, '--check exits 0 when nothing would change');
    const rep = cli('report', FIX, '--from', '18', '--to', '24', '--out', path.join(ev, 'svc-a'), '--format', 'jsonl');
    assert(rep.status === 0, 'report --format jsonl');
    const rows = readFileSync(path.join(ev, 'svc-a', 'findings.jsonl'), 'utf8').trim().split('\n');
    assert(rows.length === 6 && Object.keys(JSON.parse(rows[0])).join(',') === 'id,kbId,ruleId,severity,confidence,file,line,status', 'findings.jsonl has the fixed schema and 6 rows');
    const study = json(cli('study', ev), 'study');
    assert(study.totals.findings === 6 && study.totals.services === 1, 'study counts the fixture findings');
    assert(cli('info', '--quiet').out === '' && cli('nonsense', '--quiet').status === 2, '--quiet hides the banner but never an error');
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(ev, { recursive: true, force: true });
  }
}
step('package smoke test: the packed package installs and runs outside this repository');
{
  const q = (p) => (win ? `"${p}"` : p);
  const pack = spawnSync('npm', ['pack', '--silent'], { encoding: 'utf8', shell: win });
  if (pack.status !== 0) fail('npm pack failed: ' + pack.stderr);
  const tgzName = pack.stdout.trim().split(/\r?\n/).pop();
  const tgz = path.resolve(tgzName);
  const sandbox = mkdtempSync(path.join(tmpdir(), 'nexus-pack-'));
  try {
    const i1 = spawnSync('npm', ['init', '-y'], { cwd: sandbox, encoding: 'utf8', shell: win });
    if (i1.status !== 0) fail('npm init failed: ' + i1.stderr);
    const i2 = spawnSync('npm', ['install', '--no-audit', '--no-fund', q(tgz)], { cwd: sandbox, encoding: 'utf8', shell: win });
    if (i2.status !== 0) fail('installing the packed package failed: ' + i2.stderr);
    const pkgName = JSON.parse(readFileSync('package.json', 'utf8')).name;
    const bin = path.join(sandbox, 'node_modules', pkgName, 'dist', 'cli', 'index.js');
    const r = spawnSync(process.execPath, [bin, 'plan', '--from', '18', '--to', '24'], { encoding: 'utf8' });
    assert(r.status === 0, 'installed CLI runs: ' + r.stderr);
    assert(JSON.parse(r.stdout).majorsEvaluated.length === 6, 'installed CLI plan output');
    for (const f of ['data/dependency-compat.json', 'ops/README.md', 'ops/claude-setup/hooks/guard-bash.mjs']) assert(existsSync(path.join(sandbox, 'node_modules', pkgName, f)), 'installed package contains ' + f);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
    rmSync(tgz, { force: true });
  }
}
step('portable bundle: runs from a folder with production dependencies only');
{
  const r = spawnSync(process.execPath, ['scripts/make-portable.mjs'], { encoding: 'utf8' });
  if (r.status !== 0) fail('make-portable failed: ' + r.stdout + r.stderr);
  const portable = path.join('release', 'nexus-portable');
  for (const f of ['nexus.cmd', 'nexus.sh', 'README-PORTABLE.txt', 'CLAUDE.md', 'data/dependency-compat.json', 'ops/README.md', 'ops/runbooks/COMMON.md']) assert(existsSync(path.join(portable, f)), 'bundle contains ' + f);
  const d = spawnSync(process.execPath, [path.join(portable, 'dist', 'cli', 'index.js'), 'doctor'], { encoding: 'utf8' });
  assert(d.status === 0 && JSON.parse(d.stdout).ok === true, 'portable doctor reports ok: ' + d.stderr);
  const p = spawnSync(process.execPath, [path.join(portable, 'dist', 'cli', 'index.js'), 'detect', FIX], { encoding: 'utf8' });
  assert(p.status === 0 && JSON.parse(p.stdout).findings.length === 6, 'portable detect on fixture');
}
console.log('\nVERIFY PASSED');
