import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { appendAudit, assertAuditWritable, buildAuditRecord } from '../core/audit.js';
import { sha256Hex } from '../core/canonical.js';
import { runRecipes } from '../core/runner.js';
import { loadCompat, verifyBuiltinData } from '../core/dependency-compat.js';
import { loadKbDetails, loadKnowledgeBase } from '../kb/index.js';
import { writeReport } from '../commands/report.js';
import { CheckError, codeOf } from './errors.js';
import {
  EXPECTED_FILE, FROM_MAJOR, LOCKFILE_V1_FILES, SERVICE_FILES, TO_MAJOR, countRoutes, detectFacts, hashFixtureFolder, hashTree, loadExpected,
  lockfileV1Facts, parserCalls, planFacts, runFacts, scanFacts, type ExpectedFixture,
} from './facts.js';
import { verifyManifest } from './manifest.js';
import { failWith, notRun, pass, type CheckContext, type CheckFn, type CheckOutcome, type CheckTable, type SelftestCode } from './types.js';

/**
 * The 24 checks of `nexus selftest` (T46, SPEC phase 3 section 6.3). Each is a function of a CheckContext (see types.ts), so a test can replace
 * any single one. No check opens a network connection, starts a program (git is reached through the injected `deps.git`), reads an environment
 * variable, or changes a setting of the machine. A check returns a verdict and a code from a fixed list; it never returns text.
 *
 * Checks that need the temporary folder write only under `<root>`: the fixture copies, the generated CRLF/BOM/non-ASCII files and the
 * long-path chain. The fixture inside the installation (data/selftest) is only read.
 */

const ok = (cond: boolean, code: SelftestCode = 'UNEXPECTED_RESULT'): CheckOutcome => (cond ? pass() : failWith(code));
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function expectedOf(ctx: CheckContext): ExpectedFixture {
  try { return loadExpected(ctx.deps.fixtureDir); } catch { throw new CheckError('FIXTURE_MISSING'); }
}

function need(ctx: CheckContext): string {
  if (ctx.root === null) throw new CheckError('NOT_WRITABLE');
  return ctx.root;
}

const readText = (ctx: CheckContext, file: string): string => String(ctx.deps.fs.readFileSync(file, 'utf8'));

/** The engine edits a file in a temp folder with the real recipe runner (write needs force: a temp folder is not a git work tree). */
async function engineEdit(dir: string, recipe: string): Promise<{ edits: number; errors: number }> {
  const r = await runRecipes(dir, [recipe], { write: true, force: true });
  return { edits: r.totalEdits, errors: r.errors.length };
}

function nodeMajorOf(version: string): number {
  const n = Number(version.split('.')[0]);
  return Number.isInteger(n) ? n : NaN;
}

// ---- ST-01 .. ST-06: runtime and bundle -----------------------------------------------------------------------------------------------

const st01: CheckFn = (ctx) => {
  const major = nodeMajorOf(ctx.deps.nodeVersion);
  if (Number.isNaN(major)) return failWith('UNEXPECTED_RESULT');
  return major >= TO_MAJOR ? pass() : failWith('NODE_TOO_OLD');
};

const st02: CheckFn = (ctx) => ok(/^[a-z0-9_]{1,16}$/.test(ctx.deps.platform) && /^[a-z0-9_]{1,16}$/.test(ctx.deps.arch));

/** A tree that ships `nexus.sh` or `nexus.cmd` is a bundle. A missing or rewritten manifest then fails; it does not turn the check off (SEC-006). A developer checkout has neither launcher, so a missing manifest stays not applicable. */
function isPackagedTree(ctx: CheckContext): boolean {
  const root = ctx.deps.bundleRoot;
  return ctx.deps.fs.existsSync(path.join(root, 'nexus.sh')) || ctx.deps.fs.existsSync(path.join(root, 'nexus.cmd'));
}

const st03: CheckFn = (ctx) => {
  const v = verifyManifest(ctx.deps.bundleRoot);
  const packaged = isPackagedTree(ctx);
  if (!v.present) return packaged ? failWith('HASH_MISMATCH') : notRun(false);
  if (!v.valid) return failWith('UNEXPECTED_RESULT');
  if (v.missing.length > 0 || v.changed.length > 0 || v.extra.length > 0) return failWith('HASH_MISMATCH');
  if (packaged) {
    try { verifyBuiltinData(ctx.deps.bundleRoot); } catch { return failWith('HASH_MISMATCH'); }
  }
  return pass(true);
};

const st04: CheckFn = () => {
  const kb = loadKnowledgeBase();
  const details = loadKbDetails();
  try { loadCompat(); } catch (e) {
    const msg = e instanceof Error ? e.message : '';
    if (/hash does not match the program pin|database is missing|hash file is missing/.test(msg)) throw new CheckError('HASH_MISMATCH');
    throw e;
  }
  return ok(kb.entries.length > 0 && Object.keys(details.entries).length > 0);
};

const st05: CheckFn = (ctx) => {
  const exp = expectedOf(ctx);
  let text: string;
  try { text = readText(ctx, path.join(ctx.deps.fixtureDir, 'src', 'server.js')); } catch { throw new CheckError('FIXTURE_MISSING'); }
  const calls = parserCalls('server.js', text);
  return ok(calls > 0 && calls === exp.parser.calls);
};

const st06: CheckFn = (ctx) => {
  const exp = expectedOf(ctx);
  let actual: Record<string, string>;
  try { actual = hashFixtureFolder(ctx.deps.fixtureDir); } catch { throw new CheckError('FIXTURE_MISSING'); }
  if (Object.keys(exp.files).some((f) => actual[f] === undefined)) return failWith('FIXTURE_MISSING');
  return ok(isDeepStrictEqual(actual, exp.files), 'HASH_MISMATCH');
};

// ---- ST-07 .. ST-13: the pipeline on the embedded fixture, in a temp copy --------------------------------------------------------------

const st07: CheckFn = async (ctx) => {
  const exp = expectedOf(ctx);
  return ok(isDeepStrictEqual(await scanFacts(ctx.copyFixture('svc', SERVICE_FILES)), exp.scan));
};

const st08: CheckFn = async (ctx) => {
  const exp = expectedOf(ctx);
  const got = await detectFacts(ctx.copyFixture('svc', SERVICE_FILES));
  return ok(got.findings.length > 0 && isDeepStrictEqual(got, exp.detect));
};

const st09: CheckFn = async (ctx) => {
  const exp = expectedOf(ctx);
  const got = await planFacts(ctx.copyFixture('svc', SERVICE_FILES));
  const rules = new Set(got.ruleIds);
  return ok(got.status === exp.plan.status && got.current === exp.plan.current && isDeepStrictEqual(got.rungMajors, exp.plan.rungMajors) && exp.plan.includesRuleIds.every((r) => rules.has(r)));
};

/** Dry run reports the edits and writes nothing; then, on a second copy, the write is applied once and a second run changes nothing (idempotency). */
const st10: CheckFn = async (ctx) => {
  const exp = expectedOf(ctx);
  const dry = ctx.copyFixture('dry', SERVICE_FILES);
  const before = hashTree(dry);
  const d = await runFacts(dry, false);
  if (d.mode !== 'dry-run' || d.errors !== 0 || d.edits !== exp.run.edits || !isDeepStrictEqual(d.changed, exp.run.changed)) return failWith('UNEXPECTED_RESULT');
  if (!isDeepStrictEqual(hashTree(dry), before)) return failWith('UNEXPECTED_RESULT'); // the dry run wrote something
  const original = hashFixtureFolder(ctx.deps.fixtureDir);
  for (const f of Object.keys(SERVICE_FILES)) if (before[f] !== original[f]) return failWith('HASH_MISMATCH'); // the copy equals the manifest hashes

  const wr = ctx.copyFixture('write', SERVICE_FILES);
  const w1 = await runFacts(wr, true);
  if (w1.mode !== 'write' || w1.errors !== 0 || w1.edits !== exp.run.edits) return failWith('UNEXPECTED_RESULT');
  const afterFirst = hashTree(wr);
  if (!isDeepStrictEqual(afterFirst, exp.run.afterFiles)) return failWith('UNEXPECTED_RESULT');
  const again = await runFacts(wr, false);
  if (again.edits !== 0) return failWith('UNEXPECTED_RESULT');
  const w2 = await runFacts(wr, true);
  if (w2.edits !== 0 || w2.errors !== 0) return failWith('UNEXPECTED_RESULT');
  return ok(isDeepStrictEqual(hashTree(wr), afterFirst));
};

const st11: CheckFn = async (ctx) => {
  const exp = expectedOf(ctx);
  const svc = ctx.copyFixture('svc', SERVICE_FILES);
  const out = path.join(need(ctx), 'report-out');
  const report = await writeReport(svc, FROM_MAJOR, TO_MAJOR, out, 'json');
  const files = ctx.deps.fs.readdirSync(out).map(String).sort(byCodeUnit);
  const md = readText(ctx, path.join(out, 'report.md'));
  const ids = report.register.map((r) => r.id);
  return ok(isDeepStrictEqual(files, ['report.json', 'report.md']) && isDeepStrictEqual(ids, exp.report.register) && ids.every((id) => md.includes(id)));
};

const st12: CheckFn = (ctx) => {
  const exp = expectedOf(ctx);
  const svc = ctx.copyFixture('svc', SERVICE_FILES);
  const routes = countRoutes(readText(ctx, path.join(svc, 'src', 'server.js')));
  return ok(routes > 0 && routes === exp.inventory.routes);
};

const st13: CheckFn = (ctx) => {
  const exp = expectedOf(ctx);
  const dir = ctx.copyFixture('lockv1', LOCKFILE_V1_FILES);
  const before = hashTree(dir);
  const facts = lockfileV1Facts(dir);
  const unchanged = isDeepStrictEqual(hashTree(dir), before); // read as it is: nothing regenerated, nothing added
  return ok(unchanged && facts.partial === true && facts.missing.length > 0 && isDeepStrictEqual(facts, exp.lockfileV1));
};

// ---- ST-14, ST-15: tools ---------------------------------------------------------------------------------------------------------------

const st14: CheckFn = async (ctx) => {
  const r = await ctx.deps.git(['--version']);
  if (!r.started) return failWith('GIT_MISSING');
  if (r.timedOut) return failWith('TIMEOUT');
  return r.status === 0 ? pass() : failWith('GIT_MISSING');
};

/** Only the exit codes of `git config --get` are used (0: set, 1: not set); output is never read. */
const st15: CheckFn = async (ctx) => {
  for (const key of ['user.name', 'user.email']) {
    const r = await ctx.deps.git(['config', '--get', key]);
    if (!r.started) return failWith('GIT_MISSING');
    if (r.timedOut) return failWith('TIMEOUT');
    if (r.status !== 0) return failWith('NOT_CONFIGURED');
  }
  return pass();
};

// ---- ST-16 .. ST-24: paths, files, clock ------------------------------------------------------------------------------------------------

const st16: CheckFn = (ctx) => {
  try {
    const root = need(ctx);
    const fs = ctx.deps.fs;
    const probe = path.join(root, 'probe');
    fs.mkdirSync(probe);
    fs.writeFileSync(path.join(probe, 'probe.txt'), 'ok', 'utf8');
    const back = readText(ctx, path.join(probe, 'probe.txt'));
    fs.rmSync(probe, { recursive: true, force: true });
    return ok(back === 'ok', 'NOT_WRITABLE');
  } catch { return failWith('NOT_WRITABLE'); }
};

const st17: CheckFn = (ctx) => {
  const root = need(ctx);
  const fs = ctx.deps.fs;
  if (!path.basename(root).includes(' ')) return failWith('UNEXPECTED_RESULT'); // the temp folder is meant to contain a space
  const dir = path.join(root, 'with space', 'sub dir');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'file x.txt');
  fs.writeFileSync(file, 'spaces ok', 'utf8');
  return ok(readText(ctx, file) === 'spaces ok' && fs.readdirSync(dir).map(String).includes('file x.txt'));
};

const st18: CheckFn = (ctx) => {
  const root = need(ctx);
  const fs = ctx.deps.fs;
  try {
    const dir = path.join(root, 'n\u00f6n-\u00e4scii-\u00fc \u65e5\u672c');
    fs.mkdirSync(dir);
    const name = 'f\u00e9-\u20ac.txt';
    fs.writeFileSync(path.join(dir, name), 'non-ascii ok', 'utf8');
    const listed = fs.readdirSync(dir).map((n) => String(n).normalize('NFC'));
    return ok(readText(ctx, path.join(dir, name)) === 'non-ascii ok' && listed.includes(name.normalize('NFC')), 'NON_ASCII_PATH_FAILED');
  } catch { return failWith('NON_ASCII_PATH_FAILED'); }
};

const CRLF_SOURCE = "'use strict';\r\nconst util = require('util');\r\nconst x = [1];\r\nif (util.isArray(x)) {\r\n  console.log('array');\r\n}\r\n";
const MIXED_SOURCE = "'use strict';\nconst util = require('util');\r\nconst x = [1];\nif (util.isArray(x)) {\r\n  console.log('array');\n}\r\n";
const REWRITE = (s: string): string => s.replace('util.isArray(x)', 'Array.isArray(x)');

/** Generated at run time from strings (never stored in the repository, so autocrlf cannot change them): a CRLF file and a mixed-ending file survive an engine edit. */
const st19: CheckFn = async (ctx) => {
  const fs = ctx.deps.fs;
  for (const [label, source] of [['crlf', CRLF_SOURCE], ['mixed', MIXED_SOURCE]] as const) {
    const dir = path.join(need(ctx), label);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'a.js');
    fs.writeFileSync(file, Buffer.from(source, 'utf8'));
    const r = await engineEdit(dir, 'nexus.util-is-array');
    if (r.errors !== 0 || r.edits !== 1) return failWith('UNEXPECTED_RESULT');
    const after = Buffer.from(fs.readFileSync(file)).toString('utf8');
    if (after !== REWRITE(source)) return failWith('UNEXPECTED_RESULT');
    const endings = (s: string): string => (s.match(/\r?\n/g) ?? []).join('');
    if (endings(after) !== endings(source)) return failWith('UNEXPECTED_RESULT');
  }
  return pass();
};

/** A file with a byte order mark keeps exactly one after an engine edit. */
const st20: CheckFn = async (ctx) => {
  const fs = ctx.deps.fs;
  const dir = path.join(need(ctx), 'bom');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'a.js');
  const source = "'use strict';\nconst util = require('util');\nconst x = [1];\nconst y = util.isArray(x);\n";
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(source, 'utf8')]));
  const r = await engineEdit(dir, 'nexus.util-is-array');
  if (r.errors !== 0 || r.edits !== 1) return failWith('UNEXPECTED_RESULT');
  const after = Buffer.from(fs.readFileSync(file));
  const bomKept = after[0] === 0xef && after[1] === 0xbb && after[2] === 0xbf && !(after[3] === 0xef && after[4] === 0xbb && after[5] === 0xbf);
  return ok(bomKept && after.subarray(3).toString('utf8') === REWRITE(source));
};

/** Report only: tries a path over 260 characters and never changes the Windows long-path setting or any other setting. */
const st21: CheckFn = (ctx) => {
  const root = need(ctx);
  const fs = ctx.deps.fs;
  const top = path.join(root, 'long');
  try {
    let dir = top;
    while (dir.length <= 270) dir = path.join(dir, 'a'.repeat(40));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'file.txt');
    fs.writeFileSync(file, 'long path ok', 'utf8');
    const back = readText(ctx, file);
    try { fs.rmSync(top, { recursive: true, force: true }); } catch { /* the temp folder is removed at the end */ }
    return ok(back === 'long path ok');
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    return failWith(code === 'ENAMETOOLONG' || code === 'ENOENT' ? 'ENAMETOOLONG' : codeOf(e));
  }
};

const st22: CheckFn = (ctx) => {
  const fs = ctx.deps.fs;
  const text = 'caf\u00e9 \u20ac \u{1F600} \u65e5\u672c \u00e4\u00f6\u00fc\n';
  const file = path.join(need(ctx), 'utf8.txt');
  fs.writeFileSync(file, text, 'utf8');
  const bytes = Buffer.from(fs.readFileSync(file));
  return ok(bytes.equals(Buffer.from(text, 'utf8')) && bytes.toString('utf8') === text && sha256Hex(bytes) === sha256Hex(Buffer.from(text, 'utf8')));
};

const st23: CheckFn = (ctx) => {
  const t = ctx.deps.now().getTime();
  const from = Date.UTC(2024, 0, 1);
  const to = Date.UTC(2100, 0, 1);
  return Number.isFinite(t) && t >= from && t < to ? pass() : failWith('CLOCK_IMPLAUSIBLE');
};

const st24: CheckFn = (ctx) => {
  const file = path.join(need(ctx), 'audit.jsonl');
  try {
    assertAuditWritable(file);
    for (let i = 0; i < 2; i++) appendAudit(file, buildAuditRecord({ command: 'selftest', args: [], exitCode: 0, durationMs: 0, summary: {} }));
    const lines = readText(ctx, file).split('\n').filter(Boolean);
    return ok(lines.length === 2 && lines.every((l) => (JSON.parse(l) as { command?: string }).command === 'selftest'), 'NOT_WRITABLE');
  } catch { return failWith('NOT_WRITABLE'); }
};

export const DEFAULT_CHECKS: CheckTable = {
  'ST-01': st01, 'ST-02': st02, 'ST-03': st03, 'ST-04': st04, 'ST-05': st05, 'ST-06': st06, 'ST-07': st07, 'ST-08': st08,
  'ST-09': st09, 'ST-10': st10, 'ST-11': st11, 'ST-12': st12, 'ST-13': st13, 'ST-14': st14, 'ST-15': st15, 'ST-16': st16,
  'ST-17': st17, 'ST-18': st18, 'ST-19': st19, 'ST-20': st20, 'ST-21': st21, 'ST-22': st22, 'ST-23': st23, 'ST-24': st24,
};

export { EXPECTED_FILE };
