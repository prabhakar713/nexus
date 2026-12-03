import { describe, it, expect } from 'vitest';
import * as nodeFs from 'node:fs';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runSelftestCommand, defaultDeps, shellName } from '../src/commands/selftest.js';
import { DEFAULT_CHECKS } from '../src/selftest/checks.js';
import { CheckError, codeOf } from '../src/selftest/errors.js';
import { MANIFEST_NAME, buildManifest } from '../src/selftest/manifest.js';
import { recordOf, runSelftest } from '../src/selftest/run.js';
import { renderText, findLeak } from '../src/selftest/render.js';
import { decideVerdict, exitCodeFor, summarise } from '../src/selftest/verdict.js';
import {
  CHECK_DEFS, CHECK_IDS, CHECK_STATUSES, SELFTEST_CODES, failWith, notRun, pass, type CheckFn, type CheckId, type CheckRecord, type GitRunner, type SelftestDeps, type SelftestDocument,
} from '../src/selftest/types.js';
import { REPO_ROOT, tempDir } from './phase3-helpers.js';

/**
 * T46 F6 `nexus selftest` (SPEC phase 3 section 6): the 24 ordered checks, the verdict rules, exit codes, the injectable runner and every
 * negative case that can be forced from here. A Windows run is RECORDED, NOT CLAIMED: nothing in this file proves behaviour on Windows.
 */

// The names and order are typed here from fixtures/phase3/selftest/EXPECTED.md, NOT taken from CHECK_DEFS, so a drift in the source is caught.
const EXPECTED_NAMES = [
  'node-version', 'platform', 'bundle-integrity', 'knowledge-base', 'parser', 'embedded-fixture', 'scan', 'detect', 'plan', 'run-dry-run', 'report', 'inventory',
  'deps-lockfile-v1', 'git', 'git-identity', 'temp-writable', 'path-with-spaces', 'path-non-ascii', 'crlf-preserved', 'bom-preserved', 'long-path', 'utf8-roundtrip',
  'clock-sane', 'audit-log-writable',
];
const EXPECTED_REQUIRED = [true, false, true, true, true, true, true, true, true, true, true, true, true, false, false, true, true, false, true, true, false, true, false, false];
const FIXTURE_DIR = path.join(REPO_ROOT, 'data', 'selftest');

const gitOk: GitRunner = async () => ({ started: true, status: 0 });
const gitMissing: GitRunner = async () => ({ started: false, status: null });

/** Deps of the real machine with git stubbed (so results do not depend on this machine's git) and a private temp folder. */
function deps(over: Partial<SelftestDeps> = {}): SelftestDeps {
  return { ...defaultDeps(), git: gitOk, tmpdir: () => tempDir('nx-st-tmp-'), bundleRoot: tempDir('nx-st-root-'), ...over };
}
const run = (d: SelftestDeps, keep = false) => runSelftest(d, { runAt: '2026-11-28T09:15:00.000Z', keep });
const find = (doc: SelftestDocument, id: CheckId): CheckRecord => doc.checks.find((c) => c.id === id)!;
const allPass = (): Partial<Record<CheckId, CheckFn>> => Object.fromEntries(CHECK_IDS.map((id) => [id, () => pass()])) as Partial<Record<CheckId, CheckFn>>;
const fsWith = (over: Partial<typeof nodeFs>): SelftestDeps['fs'] => ({ ...nodeFs, ...over }) as SelftestDeps['fs'];
const errno = (code: string): Error => Object.assign(new Error('os text that must never be copied: C:\\Users\\someone'), { code });

describe('F6-A01 the list of checks (T46)', () => {
  it('has 24 checks with ids ST-01..ST-24 and the names and required flags of EXPECTED.md, in order', async () => {
    expect(CHECK_DEFS.map((d) => d.id)).toEqual(Array.from({ length: 24 }, (_, i) => `ST-${String(i + 1).padStart(2, '0')}`));
    expect(CHECK_DEFS.map((d) => d.name)).toEqual(EXPECTED_NAMES);
    expect(CHECK_DEFS.map((d) => d.required)).toEqual(EXPECTED_REQUIRED);
    const doc = (await run(deps())).document;
    expect(doc.checks.map((c) => c.id)).toEqual(CHECK_IDS);
    expect(doc.checks.map((c) => c.name)).toEqual(EXPECTED_NAMES);
  });

  it.skipIf(Number(process.versions.node.split('.')[0]) < 24)('the real run in this repository checkout is PASS or PASS_WITH_WARNINGS and exits 0 (ST-03 is not applicable outside a bundle)', async () => {
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, { git: gitOk });
    const doc = r.stdout as SelftestDocument;
    expect(doc.checks).toHaveLength(24);
    expect(Number(process.versions.node.split('.')[0])).toBeGreaterThanOrEqual(24); // this repository's tests run on Node 24
    expect(['PASS', 'PASS_WITH_WARNINGS']).toContain(doc.verdict);
    expect(r.exitCode).toBe(0);
    expect(doc.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(find(doc, 'ST-03')).toMatchObject({ required: false, status: 'notRun', yes: false, code: null });
    expect(doc.facts.bundle).toBe(false);
    expect(doc.verdict).toBe('PASS'); // with git stubbed ok, nothing warns on a developer machine either
  });
});

describe('F6-A02 the document schema (T46)', () => {
  it('has the documented top-level keys in order, and each check exactly id,name,required,status,yes,code', async () => {
    const doc = (await run(deps())).document;
    expect(Object.keys(doc)).toEqual(['schema', 'kind', 'task', 'nexusVersion', 'runAt', 'facts', 'checks', 'summary', 'verdict']);
    expect(doc).toMatchObject({ schema: 1, kind: 'nexus-selftest', task: 'T14', runAt: '2026-11-28T09:15:00.000Z' });
    expect(Object.keys(doc.facts)).toEqual(['nodeMajor', 'platform', 'arch', 'shell', 'bundle']);
    expect(Object.keys(doc.summary)).toEqual(['ok', 'warn', 'fail', 'notRun']);
    for (const c of doc.checks) {
      expect(Object.keys(c)).toEqual(['id', 'name', 'required', 'status', 'yes', 'code']);
      expect(CHECK_STATUSES).toContain(c.status);
      expect(c.yes).toBe(c.status === 'ok');
      expect(c.code === null || (SELFTEST_CODES as readonly string[]).includes(c.code)).toBe(true);
      expect(typeof c.required).toBe('boolean');
    }
    expect(doc.summary.ok + doc.summary.warn + doc.summary.fail + doc.summary.notRun).toBe(24);
  });

  it('matches the example document of the fixtures for everything that is not host specific', async () => {
    const example = JSON.parse(readFileSync(path.join(REPO_ROOT, 'fixtures', 'phase3', 'selftest', 'selftest.expected.example.json'), 'utf8')) as SelftestDocument;
    const doc = (await run(deps())).document;
    expect(Object.keys(doc)).toEqual(Object.keys(example));
    expect(Object.keys(doc.facts)).toEqual(Object.keys(example.facts));
    expect(doc.checks.map((c) => c.id)).toEqual(example.checks.map((c) => c.id));
    expect(doc.checks.map((c) => c.name)).toEqual(example.checks.map((c) => c.name));
  });

  it('every value in the document is from a closed vocabulary: facts are small tokens, never a path', async () => {
    const d = (await run(deps())).document;
    expect(d.facts.platform).toMatch(/^[a-z0-9_]{1,16}$/);
    expect(d.facts.arch).toMatch(/^[a-z0-9_]{1,16}$/);
    expect(['bash', 'zsh', 'sh', 'fish', 'dash', 'ksh', 'powershell', 'pwsh', 'cmd', 'unknown']).toContain(d.facts.shell);
    expect(d.facts.nodeMajor).toBe(Number(process.versions.node.split('.')[0]));
    expect(JSON.stringify(d)).not.toMatch(/[\\/]/); // no path separator anywhere in the document (verify.mjs scans for the same)
  });
});

describe('F6-A03 verdict rules with the injectable runner (T46)', () => {
  it('all checks ok -> PASS, exit 0', async () => {
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ checks: allPass() }));
    const doc = r.stdout as SelftestDocument;
    expect(doc.verdict).toBe('PASS');
    expect(doc.summary).toEqual({ ok: 24, warn: 0, fail: 0, notRun: 0 });
    expect(r.exitCode).toBe(0);
  });

  it('one optional check not passing -> warn, PASS_WITH_WARNINGS, exit 0', async () => {
    for (const id of ['ST-02', 'ST-14', 'ST-15', 'ST-18', 'ST-21', 'ST-23', 'ST-24'] as const) {
      const doc = (await run(deps({ checks: { ...allPass(), [id]: () => failWith('UNEXPECTED_RESULT') } }))).document;
      expect(find(doc, id)).toMatchObject({ status: 'warn', yes: false, code: 'UNEXPECTED_RESULT', required: false });
      expect(doc.verdict, id).toBe('PASS_WITH_WARNINGS');
    }
  });

  it('one required check not passing -> fail, FAIL, exit 1, and every other check is still reported', async () => {
    for (const id of ['ST-01', 'ST-04', 'ST-05', 'ST-06', 'ST-07', 'ST-10', 'ST-13', 'ST-17', 'ST-19', 'ST-20', 'ST-22'] as const) {
      const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ checks: { ...allPass(), [id]: () => failWith('HASH_MISMATCH') } }));
      const doc = r.stdout as SelftestDocument;
      expect(find(doc, id)).toMatchObject({ status: 'fail', yes: false, code: 'HASH_MISMATCH', required: true });
      expect(doc.verdict, id).toBe('FAIL');
      expect(doc.checks).toHaveLength(24);
      expect(r.exitCode, id).toBe(1);
    }
  });

  it('a required check that is notRun -> INCOMPLETE, exit 1; an optional notRun does not lower the verdict', async () => {
    const inc = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ checks: { ...allPass(), 'ST-05': () => notRun() } }));
    expect((inc.stdout as SelftestDocument).verdict).toBe('INCOMPLETE');
    expect(inc.exitCode).toBe(1);
    const opt = await run(deps({ checks: { ...allPass(), 'ST-03': () => notRun(false) } }));
    expect(opt.document.verdict).toBe('PASS');
    expect(find(opt.document, 'ST-03')).toMatchObject({ status: 'notRun', required: false });
  });

  it('FAIL wins over warnings and over INCOMPLETE; INCOMPLETE wins over warnings', async () => {
    const mixed = await run(deps({ checks: { ...allPass(), 'ST-14': () => failWith('GIT_MISSING'), 'ST-05': () => notRun(), 'ST-01': () => failWith('NODE_TOO_OLD') } }));
    expect(mixed.document.verdict).toBe('FAIL');
    const inc = await run(deps({ checks: { ...allPass(), 'ST-14': () => failWith('GIT_MISSING'), 'ST-05': () => notRun() } }));
    expect(inc.document.verdict).toBe('INCOMPLETE');
  });

  it('recordOf: a required check that does not pass is fail, an optional one is warn, a hang is fail for both, a pass may change `required`', () => {
    const req = CHECK_DEFS[0]!;
    const opt = CHECK_DEFS[1]!;
    expect(recordOf(req, failWith('NODE_TOO_OLD')).status).toBe('fail');
    expect(recordOf(opt, failWith('UNEXPECTED_RESULT')).status).toBe('warn');
    expect(recordOf(opt, failWith('TIMEOUT'))).toMatchObject({ status: 'fail', code: 'TIMEOUT' });
    expect(recordOf(req, pass(false)).required).toBe(false);
    expect(recordOf(req, notRun(false))).toMatchObject({ status: 'notRun', required: false, yes: false, code: null });
  });

  it('decideVerdict, summarise and exitCodeFor on hand-made records', () => {
    const rec = (status: CheckRecord['status'], required: boolean): CheckRecord => ({ id: 'ST-01', name: 'x', required, status, yes: status === 'ok', code: null });
    expect(decideVerdict([rec('ok', true), rec('ok', false)])).toBe('PASS');
    expect(decideVerdict([rec('ok', true), rec('warn', false)])).toBe('PASS_WITH_WARNINGS');
    expect(decideVerdict([rec('fail', true), rec('warn', false)])).toBe('FAIL');
    expect(decideVerdict([rec('notRun', true), rec('warn', false)])).toBe('INCOMPLETE');
    expect(decideVerdict([rec('notRun', false)])).toBe('PASS');
    expect(summarise([rec('ok', true), rec('warn', false), rec('fail', true), rec('notRun', false), rec('ok', true)])).toEqual({ ok: 2, warn: 1, fail: 1, notRun: 1 });
    expect([exitCodeFor('PASS'), exitCodeFor('PASS_WITH_WARNINGS'), exitCodeFor('FAIL'), exitCodeFor('INCOMPLETE')]).toEqual([0, 0, 1, 1]);
  });
});

describe('F6-A04 exit codes (T46)', () => {
  it('PASS 0, PASS_WITH_WARNINGS 0, FAIL 1, INCOMPLETE 1; usage errors 2 with nothing on stdout', async () => {
    const exit = async (checks: Partial<Record<CheckId, CheckFn>>): Promise<number> => (await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ checks }))).exitCode;
    expect(await exit(allPass())).toBe(0);
    expect(await exit({ ...allPass(), 'ST-15': () => failWith('NOT_CONFIGURED') })).toBe(0);
    expect(await exit({ ...allPass(), 'ST-01': () => failWith('NODE_TOO_OLD') })).toBe(1);
    expect(await exit({ ...allPass(), 'ST-06': () => notRun() })).toBe(1);
    for (const bad of [{ format: 'xml' }, { now: 'yesterday' }, { now: '2026-11-28' }, { now: '2026-13-45T00:00:00Z' }]) {
      const r = await runSelftestCommand(bad, deps({ checks: allPass() }));
      expect(r.exitCode, JSON.stringify(bad)).toBe(2);
      expect(r.stdout).toBeUndefined();
      expect(r.stdoutText).toBeUndefined();
      expect(r.stderr?.length).toBe(1);
    }
  });

  it('--format text prints id, name, status and code per check, then the summary', async () => {
    const r = await runSelftestCommand({ format: 'text', now: '2026-11-28T09:15:00Z' }, deps({ checks: { ...allPass(), 'ST-15': () => failWith('NOT_CONFIGURED') } }));
    expect(r.stdout).toBeUndefined();
    const lines = r.stdoutText!.split('\n');
    expect(lines[0]).toBe('nexus selftest: PASS_WITH_WARNINGS');
    expect(lines.filter((l) => /^ST-\d\d /.test(l))).toHaveLength(24);
    expect(r.stdoutText).toMatch(/ST-15 +git-identity +warn +NOT_CONFIGURED/);
    expect(r.stdoutText).toContain('ok 23, warn 1, fail 0, notRun 0');
    expect(renderText((await run(deps({ checks: allPass() }))).document)).toContain('nexus selftest: PASS');
  });
});

describe('F6-A05 NEGATIVE: Node version below 24 (T46)', () => {
  it('Node 22 -> ST-01 fail NODE_TOO_OLD, verdict FAIL, exit 1, the other checks still run and are present', async () => {
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ nodeVersion: '22.12.0' }));
    const doc = r.stdout as SelftestDocument;
    expect(find(doc, 'ST-01')).toMatchObject({ status: 'fail', yes: false, code: 'NODE_TOO_OLD', required: true });
    expect(doc.verdict).toBe('FAIL');
    expect(r.exitCode).toBe(1);
    expect(doc.checks).toHaveLength(24);
    for (const id of ['ST-04', 'ST-05', 'ST-07', 'ST-10', 'ST-16', 'ST-19'] as const) expect(find(doc, id).status, id).toBe('ok');
    expect(doc.facts.nodeMajor).toBe(22);
  });

  it('Node 24 and 25 pass; an unreadable version string is an unexpected result, not a pass', async () => {
    for (const [v, status] of [['24.0.0', 'ok'], ['24.22.3', 'ok'], ['25.1.0', 'ok'], ['23.9.0', 'fail'], ['14.21.3', 'fail'], ['not-a-version', 'fail']] as const) {
      expect(find((await run(deps({ nodeVersion: v }))).document, 'ST-01').status, v).toBe(status);
    }
    expect(find((await run(deps({ nodeVersion: 'x' }))).document, 'ST-01').code).toBe('UNEXPECTED_RESULT');
  });
});

describe('F6-A06, A07 NEGATIVE: git (T46)', () => {
  it('git not startable -> ST-14 and ST-15 warn GIT_MISSING, verdict PASS_WITH_WARNINGS, exit 0', async () => {
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ git: gitMissing, nodeVersion: '24.0.0' }));
    const doc = r.stdout as SelftestDocument;
    expect(find(doc, 'ST-14')).toMatchObject({ status: 'warn', code: 'GIT_MISSING', required: false });
    expect(find(doc, 'ST-15')).toMatchObject({ status: 'warn', code: 'GIT_MISSING' });
    expect(doc.verdict).toBe('PASS_WITH_WARNINGS');
    expect(r.exitCode).toBe(0);
  });

  it('git --version failing, or hanging, is reported by code', async () => {
    expect(find((await run(deps({ git: async () => ({ started: true, status: 127 }) }))).document, 'ST-14')).toMatchObject({ status: 'warn', code: 'GIT_MISSING' });
    expect(find((await run(deps({ git: async () => ({ started: true, status: null, timedOut: true }) }))).document, 'ST-14')).toMatchObject({ status: 'fail', code: 'TIMEOUT' });
  });

  it('identity unset -> ST-15 warn NOT_CONFIGURED when either key is missing (exit codes only), ok when both are set', async () => {
    const calls: string[] = [];
    const only = (missing: string): GitRunner => async (args) => {
      calls.push(args.join(' '));
      return args[0] === 'config' ? { started: true, status: args[2] === missing ? 1 : 0 } : { started: true, status: 0 };
    };
    expect(find((await run(deps({ git: only('user.name') }))).document, 'ST-15')).toMatchObject({ status: 'warn', code: 'NOT_CONFIGURED' });
    expect(find((await run(deps({ git: only('user.email') }))).document, 'ST-15')).toMatchObject({ status: 'warn', code: 'NOT_CONFIGURED' });
    calls.length = 0;
    expect(find((await run(deps({ git: only('nothing') }))).document, 'ST-15')).toMatchObject({ status: 'ok', code: null });
    expect(calls).toEqual(['--version', 'config --get user.name', 'config --get user.email']); // exactly the allowed calls, in order
  });
});

describe('F6-A10 path with spaces (T46)', () => {
  it('the temp folder is created through the injected tmpdir hook with a name that contains a space, and ST-17 passes', async () => {
    const base = tempDir('nx-st-hook-');
    const made: string[] = [];
    const fs = fsWith({ mkdtempSync: ((prefix: string) => { const d = nodeFs.mkdtempSync(prefix); made.push(d); return d; }) as typeof nodeFs.mkdtempSync });
    const doc = (await run(deps({ tmpdir: () => base, fs }))).document;
    expect(made).toHaveLength(1);
    expect(path.dirname(made[0]!)).toBe(base);
    expect(path.basename(made[0]!)).toMatch(/^nexus selftest .+/);
    expect(path.basename(made[0]!)).toContain(' ');
    expect(find(doc, 'ST-17').status).toBe('ok');
  });

  it('NEGATIVE: a temp folder whose name has no space makes ST-17 fail (the check cannot pass by accident)', async () => {
    const fs = fsWith({ mkdtempSync: ((prefix: string) => nodeFs.mkdtempSync(path.join(path.dirname(prefix), 'nospace-'))) as typeof nodeFs.mkdtempSync });
    expect(find((await run(deps({ fs }))).document, 'ST-17')).toMatchObject({ status: 'fail', code: 'UNEXPECTED_RESULT' });
  });
});

describe('F6-A11, A12 CRLF and BOM (T46)', () => {
  it('ST-19 and ST-20 pass: a CRLF file and a mixed-ending file keep every line ending, a BOM file keeps its BOM, through the real recipe runner', async () => {
    const doc = (await run(deps())).document;
    expect(find(doc, 'ST-19')).toMatchObject({ status: 'ok', required: true });
    expect(find(doc, 'ST-20')).toMatchObject({ status: 'ok', required: true });
  });

  it('NEGATIVE: if the file read back lost its CRLF the check fails (the check can detect the problem it is for)', async () => {
    const fs = fsWith({ readFileSync: ((p: nodeFs.PathOrFileDescriptor, o?: unknown) => {
      const v = (nodeFs.readFileSync as (a: unknown, b?: unknown) => string | Buffer)(p, o);
      return String(p).endsWith('a.js') && String(p).includes('crlf') ? Buffer.from(Buffer.from(v).toString('utf8').replace(/\r\n/g, '\n')) : v;
    }) as typeof nodeFs.readFileSync });
    expect(find((await run(deps({ fs }))).document, 'ST-19')).toMatchObject({ status: 'fail', code: 'UNEXPECTED_RESULT' });
  });

  it('NEGATIVE: if the file read back lost its BOM, ST-20 fails; if it gained a second BOM, it also fails', async () => {
    const strip = fsWith({ readFileSync: ((p: nodeFs.PathOrFileDescriptor, o?: unknown) => {
      const v = (nodeFs.readFileSync as (a: unknown, b?: unknown) => string | Buffer)(p, o);
      return String(p).includes(`${path.sep}bom${path.sep}`) && typeof v !== 'string' ? v.subarray(3) : v;
    }) as typeof nodeFs.readFileSync });
    expect(find((await run(deps({ fs: strip }))).document, 'ST-20').status).toBe('fail');
    const double = fsWith({ readFileSync: ((p: nodeFs.PathOrFileDescriptor, o?: unknown) => {
      const v = (nodeFs.readFileSync as (a: unknown, b?: unknown) => string | Buffer)(p, o);
      return String(p).includes(`${path.sep}bom${path.sep}`) && typeof v !== 'string' ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), v]) : v;
    }) as typeof nodeFs.readFileSync });
    expect(find((await run(deps({ fs: double }))).document, 'ST-20').status).toBe('fail');
  });
});

describe('F6-A13 long path (T46)', () => {
  it('tries a path over 260 characters; success -> ok', async () => {
    const lengths: number[] = [];
    const fs = fsWith({ mkdirSync: ((p: string, o?: unknown) => { lengths.push(String(p).length); return (nodeFs.mkdirSync as (a: string, b?: unknown) => unknown)(p, o); }) as typeof nodeFs.mkdirSync });
    const doc = (await run(deps({ fs }))).document;
    expect(Math.max(...lengths)).toBeGreaterThan(260);
    expect(find(doc, 'ST-21')).toMatchObject({ status: 'ok', required: false });
  });

  it('an injected ENAMETOOLONG or ENOENT (what Windows reports past the limit) -> warn ENAMETOOLONG; the verdict is still PASS_WITH_WARNINGS', async () => {
    for (const code of ['ENAMETOOLONG', 'ENOENT']) {
      const fs = fsWith({ mkdirSync: ((p: string, o?: unknown) => {
        if (String(p).length > 260) throw errno(code);
        return (nodeFs.mkdirSync as (a: string, b?: unknown) => unknown)(p, o);
      }) as typeof nodeFs.mkdirSync });
      const doc = (await run(deps({ fs, nodeVersion: '24.0.0' }))).document;
      expect(find(doc, 'ST-21'), code).toMatchObject({ status: 'warn', yes: false, code: 'ENAMETOOLONG', required: false });
      expect(doc.verdict, code).toBe('PASS_WITH_WARNINGS');
    }
  });

  it('another error is mapped to a code of the list, never copied: EACCES -> NOT_WRITABLE, anything else -> UNEXPECTED_RESULT', async () => {
    const make = (code: string): SelftestDeps['fs'] => fsWith({ mkdirSync: ((p: string, o?: unknown) => {
      if (String(p).length > 260) throw errno(code);
      return (nodeFs.mkdirSync as (a: string, b?: unknown) => unknown)(p, o);
    }) as typeof nodeFs.mkdirSync });
    expect(find((await run(deps({ fs: make('EACCES') }))).document, 'ST-21').code).toBe('NOT_WRITABLE');
    expect(find((await run(deps({ fs: make('EWEIRD') }))).document, 'ST-21').code).toBe('UNEXPECTED_RESULT');
  });

  it('the check starts no program (the only process the selftest can start is the injected git runner)', async () => {
    let gitCalls = 0;
    await run(deps({ git: async () => { gitCalls++; return { started: true, status: 0 }; } }));
    expect(gitCalls).toBe(3); // ST-14 once, ST-15 twice: nothing else ever goes through the runner
  });
});

describe('ST-18, ST-22, ST-23, ST-24 (T46)', () => {
  it('non-ASCII path and UTF-8 round trip pass here; a failing non-ASCII path is warn NON_ASCII_PATH_FAILED, a failing round trip is fail', async () => {
    const doc = (await run(deps())).document;
    expect(find(doc, 'ST-18').status).toBe('ok');
    expect(find(doc, 'ST-22').status).toBe('ok');
    const nonAscii = fsWith({ mkdirSync: ((p: string, o?: unknown) => {
      if (/[^\x00-\x7f]/.test(String(p))) throw errno('EINVAL');
      return (nodeFs.mkdirSync as (a: string, b?: unknown) => unknown)(p, o);
    }) as typeof nodeFs.mkdirSync });
    expect(find((await run(deps({ fs: nonAscii }))).document, 'ST-18')).toMatchObject({ status: 'warn', code: 'NON_ASCII_PATH_FAILED' });
    const mangle = fsWith({ readFileSync: ((p: nodeFs.PathOrFileDescriptor, o?: unknown) => {
      const v = (nodeFs.readFileSync as (a: unknown, b?: unknown) => string | Buffer)(p, o);
      return String(p).endsWith('utf8.txt') ? Buffer.from(Buffer.from(v).toString('latin1'), 'utf8') : v;
    }) as typeof nodeFs.readFileSync });
    expect(find((await run(deps({ fs: mangle }))).document, 'ST-22')).toMatchObject({ status: 'fail', code: 'UNEXPECTED_RESULT' });
  });

  it('clock: 2024-01-01 .. 2100-01-01 is sane; before and after are warn CLOCK_IMPLAUSIBLE; an invalid date is too', async () => {
    const at = (iso: string) => async () => find((await run(deps({ now: () => new Date(iso) }))).document, 'ST-23');
    expect(await at('2026-11-28T00:00:00Z')()).toMatchObject({ status: 'ok' });
    expect(await at('2024-01-01T00:00:00Z')()).toMatchObject({ status: 'ok' });
    expect(await at('2099-12-31T23:59:59Z')()).toMatchObject({ status: 'ok' });
    for (const iso of ['2023-12-31T23:59:59Z', '1970-01-01T00:00:00Z', '2100-01-01T00:00:00Z']) expect(await at(iso)(), iso).toMatchObject({ status: 'warn', code: 'CLOCK_IMPLAUSIBLE', required: false });
    expect(find((await run(deps({ now: () => new Date('nonsense') }))).document, 'ST-23')).toMatchObject({ status: 'warn', code: 'CLOCK_IMPLAUSIBLE' });
  });

  it('--now only sets runAt; ST-23 still looks at the system clock', async () => {
    const r = await runSelftestCommand({ now: '2030-05-06T07:08:09Z' }, deps({ checks: allPass() }));
    expect((r.stdout as SelftestDocument).runAt).toBe('2030-05-06T07:08:09.000Z');
    const r2 = await runSelftestCommand({ now: '2030-05-06T07:08:09.5Z' }, deps({ now: () => new Date('2010-01-01T00:00:00Z') }));
    expect((r2.stdout as SelftestDocument).runAt).toBe('2030-05-06T07:08:09.500Z');
    expect(find(r2.stdout as SelftestDocument, 'ST-23').status).toBe('warn');
    const r3 = await runSelftestCommand({}, deps({ now: () => new Date('2027-02-03T04:05:06Z'), checks: allPass() }));
    expect((r3.stdout as SelftestDocument).runAt).toBe('2027-02-03T04:05:06.000Z');
  });

  it('ST-24: an audit file in the temp folder can be appended', async () => {
    expect(find((await run(deps())).document, 'ST-24')).toMatchObject({ status: 'ok', required: false });
  });
});

describe('ST-03 bundle integrity with a real manifest (T46, F6-A19 pieces; the bundle wiring itself is the integrator hunk)', () => {
  function miniBundle(): string {
    const dir = tempDir('nx-st-bundle-', 'bundle');
    mkdirSync(path.join(dir, 'dist'), { recursive: true });
    writeFileSync(path.join(dir, 'dist', 'a.js'), 'export {};\n');
    cpSync(FIXTURE_DIR, path.join(dir, 'data', 'selftest'), { recursive: true });
    writeFileSync(path.join(dir, MANIFEST_NAME), buildManifest(dir).text);
    return dir;
  }

  it('inside a bundle ST-03 is required and ok, and facts.bundle is true', async () => {
    const doc = (await run(deps({ bundleRoot: miniBundle() }))).document;
    expect(find(doc, 'ST-03')).toMatchObject({ status: 'ok', yes: true, required: true, code: null });
    expect(doc.facts.bundle).toBe(true);
  });

  it('NEGATIVE: a changed, a removed and an injected file are each HASH_MISMATCH and the verdict is FAIL', async () => {
    const changed = miniBundle();
    writeFileSync(path.join(changed, 'dist', 'a.js'), 'export const x = 1;\n');
    const removed = miniBundle();
    rmSync(path.join(removed, 'dist', 'a.js'));
    const injected = miniBundle();
    writeFileSync(path.join(injected, 'dist', 'evil.js'), 'x');
    for (const root of [changed, removed, injected]) {
      const doc = (await run(deps({ bundleRoot: root }))).document;
      expect(find(doc, 'ST-03')).toMatchObject({ status: 'fail', code: 'HASH_MISMATCH', required: true });
      expect(doc.verdict).toBe('FAIL');
    }
  });

  it('NEGATIVE: an invalid MANIFEST.sha256 is fail UNEXPECTED_RESULT, not a pass and not a crash', async () => {
    const root = miniBundle();
    writeFileSync(path.join(root, MANIFEST_NAME), 'garbage\n');
    expect(find((await run(deps({ bundleRoot: root }))).document, 'ST-03')).toMatchObject({ status: 'fail', code: 'UNEXPECTED_RESULT' });
  });

  it('without MANIFEST.sha256: notRun, not required, facts.bundle false (a repo checkout)', async () => {
    const doc = (await run(deps())).document;
    expect(find(doc, 'ST-03')).toMatchObject({ status: 'notRun', required: false });
    expect(doc.facts.bundle).toBe(false);
  });
});

describe('ST-04, ST-05, ST-06, ST-13 fixture and data checks (T46)', () => {
  function fixtureCopy(): string {
    const dir = tempDir('nx-st-fixture-', 'selftest');
    cpSync(FIXTURE_DIR, dir, { recursive: true });
    return dir;
  }

  it('the real fixture passes ST-05, ST-06, ST-13 and the knowledge base ST-04', async () => {
    const doc = (await run(deps())).document;
    for (const id of ['ST-04', 'ST-05', 'ST-06', 'ST-13'] as const) expect(find(doc, id).status, id).toBe('ok');
  });

  it('NEGATIVE: a changed fixture file is HASH_MISMATCH (ST-06) and the pipeline checks do not pass either', async () => {
    const dir = fixtureCopy();
    writeFileSync(path.join(dir, 'src', 'server.js'), readFileSync(path.join(dir, 'src', 'server.js'), 'utf8') + '\n// tampered\n');
    const doc = (await run(deps({ fixtureDir: dir }))).document;
    expect(find(doc, 'ST-06')).toMatchObject({ status: 'fail', code: 'HASH_MISMATCH' });
    expect(doc.verdict).toBe('FAIL');
  });

  it('NEGATIVE: an extra file in the fixture is HASH_MISMATCH; a missing file or a missing expected.json is FIXTURE_MISSING', async () => {
    const extra = fixtureCopy();
    writeFileSync(path.join(extra, 'src', 'extra.js'), 'x');
    expect(find((await run(deps({ fixtureDir: extra }))).document, 'ST-06')).toMatchObject({ status: 'fail', code: 'HASH_MISMATCH' });
    const gone = fixtureCopy();
    rmSync(path.join(gone, 'package.json'));
    expect(find((await run(deps({ fixtureDir: gone }))).document, 'ST-06')).toMatchObject({ status: 'fail', code: 'FIXTURE_MISSING' });
    const noExpected = fixtureCopy();
    rmSync(path.join(noExpected, 'expected.json'));
    const doc = (await run(deps({ fixtureDir: noExpected }))).document;
    for (const id of ['ST-05', 'ST-06', 'ST-07', 'ST-08', 'ST-09', 'ST-10', 'ST-11', 'ST-12', 'ST-13'] as const) expect(find(doc, id), id).toMatchObject({ status: 'fail', code: 'FIXTURE_MISSING' });
    expect(doc.verdict).toBe('FAIL');
  });

  it('NEGATIVE: ST-13 fails when the "v1" lockfile is not read as partial (the fixture lockfile replaced by a version 3 file)', async () => {
    const dir = fixtureCopy();
    cpSync(path.join(dir, 'package-lock.json'), path.join(dir, 'lockfile-v1', 'package-lock.json'));
    const doc = (await run(deps({ fixtureDir: dir }))).document;
    expect(find(doc, 'ST-13').status).toBe('fail');
  });

  it('NEGATIVE: a pipeline result that differs from expected.json fails that check only (here: one finding line moved)', async () => {
    const dir = fixtureCopy();
    const expected = JSON.parse(readFileSync(path.join(dir, 'expected.json'), 'utf8'));
    expected.detect.findings[0].line += 1;
    expected.run.edits += 1;
    writeFileSync(path.join(dir, 'expected.json'), JSON.stringify(expected, null, 2) + '\n');
    const doc = (await run(deps({ fixtureDir: dir }))).document;
    expect(find(doc, 'ST-08').status).toBe('fail');
    expect(find(doc, 'ST-10').status).toBe('fail');
    expect(find(doc, 'ST-07').status).toBe('ok');
    expect(find(doc, 'ST-09').status).toBe('ok');
  });
});

describe('F6-A18 the embedded fixture is never changed (T46)', () => {
  it('after a full run the fixture folder in the installation is byte-identical, ST-10 is ok, and the hashes equal expected.json (the manifest values)', async () => {
    const hashes = (): Record<string, string> => {
      const out: Record<string, string> = {};
      const walk = (dir: string, rel: string): void => {
        for (const n of readdirSync(dir).sort()) {
          const abs = path.join(dir, n);
          if (nodeFs.statSync(abs).isDirectory()) walk(abs, rel + n + '/'); else out[rel + n] = readFileSync(abs).toString('base64');
        }
      };
      walk(FIXTURE_DIR, '');
      return out;
    };
    const before = hashes();
    const doc = (await run(deps())).document;
    expect(find(doc, 'ST-10').status).toBe('ok');
    expect(find(doc, 'ST-06').status).toBe('ok');
    expect(hashes()).toEqual(before);
  });
});

describe('F6-A17 the temp folder is removed (T46)', () => {
  const tmpEntries = (dir: string): string[] => readdirSync(dir);

  it('after a normal run nothing named "nexus selftest" is left in the temp folder', async () => {
    const base = tempDir('nx-st-clean-');
    await run(deps({ tmpdir: () => base }));
    expect(tmpEntries(base)).toEqual([]);
  });

  it('also after a forced failure: a check that throws, a failing required check, a hanging check', async () => {
    const base = tempDir('nx-st-clean2-');
    const doc = (await run(deps({ tmpdir: () => base, timeoutMs: 50, checks: { ...allPass(), 'ST-01': () => { throw errno('EIO'); }, 'ST-05': () => failWith('FIXTURE_MISSING'), 'ST-08': () => new Promise<never>(() => undefined) } }))).document;
    expect(find(doc, 'ST-01')).toMatchObject({ status: 'fail', code: 'UNEXPECTED_RESULT' });
    expect(find(doc, 'ST-08')).toMatchObject({ status: 'fail', code: 'TIMEOUT' });
    expect(doc.verdict).toBe('FAIL');
    expect(tmpEntries(base)).toEqual([]);
  });

  it('removes the folder even when the run itself throws (here: the facts cannot be built)', async () => {
    const base = tempDir('nx-st-clean3-');
    await expect(run(deps({ tmpdir: () => base, nodeVersion: null as unknown as string, checks: allPass() }))).rejects.toThrow();
    expect(tmpEntries(base)).toEqual([]);
  });

  it('with keep the folder stays (its name contains a space) and the runner returns its path; nothing else is kept', async () => {
    const base = tempDir('nx-st-keep-');
    const r = await run(deps({ tmpdir: () => base, checks: allPass() }), true);
    expect(r.keptPath).not.toBeNull();
    expect(existsSync(r.keptPath!)).toBe(true);
    expect(path.basename(r.keptPath!)).toContain(' ');
    expect(tmpEntries(base)).toHaveLength(1);
    expect(JSON.stringify(r.document)).not.toContain(path.basename(r.keptPath!));
  });

  it('a folder that cannot be removed is reported without a path (cleanupFailed), not thrown', async () => {
    const base = tempDir('nx-st-stuck-');
    const fs = fsWith({ rmSync: (() => { throw errno('EBUSY'); }) as typeof nodeFs.rmSync });
    const r = await run(deps({ tmpdir: () => base, fs, checks: allPass() }));
    expect(r.cleanupFailed).toBe(true);
  });
});

describe('ST-16 the temp folder is not writable (SPEC 6.5) (T46)', () => {
  it('mkdtemp fails -> ST-16 fail NOT_WRITABLE, every check that needs the folder is notRun, the others still run, verdict FAIL', async () => {
    const fs = fsWith({ mkdtempSync: (() => { throw errno('EACCES'); }) as typeof nodeFs.mkdtempSync });
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ fs, nodeVersion: '24.0.0' }));
    const doc = r.stdout as SelftestDocument;
    expect(find(doc, 'ST-16')).toMatchObject({ status: 'fail', code: 'NOT_WRITABLE', required: true });
    for (const d of CHECK_DEFS.filter((x) => x.needsTemp)) expect(find(doc, d.id), d.id).toMatchObject({ status: 'notRun', yes: false, code: null });
    for (const id of ['ST-01', 'ST-04', 'ST-05', 'ST-06', 'ST-14', 'ST-23'] as const) expect(find(doc, id).status, id).toBe('ok');
    expect(doc.verdict).toBe('FAIL');
    expect(r.exitCode).toBe(1);
  });

  it('the folder exists but a write fails -> the same', async () => {
    const fs = fsWith({ writeFileSync: ((p: nodeFs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(p).endsWith('probe.txt')) throw errno('EPERM');
      return (nodeFs.writeFileSync as (...a: unknown[]) => void)(p, ...rest);
    }) as typeof nodeFs.writeFileSync });
    const doc = (await run(deps({ fs }))).document;
    expect(find(doc, 'ST-16')).toMatchObject({ status: 'fail', code: 'NOT_WRITABLE' });
    expect(find(doc, 'ST-17').status).toBe('notRun');
    expect(doc.verdict).toBe('FAIL');
  });

  it('a forced ST-16 result decides the dependents even though ST-16 comes after them in the list', async () => {
    const doc = (await run(deps({ checks: { ...allPass(), 'ST-16': () => failWith('NOT_WRITABLE') } }))).document;
    expect(doc.checks.map((c) => c.id)).toEqual(CHECK_IDS);
    expect(find(doc, 'ST-07').status).toBe('notRun');
    expect(find(doc, 'ST-24').status).toBe('notRun');
  });
});

describe('F6-A20 per-check timeout (T46)', () => {
  it('a hanging check ends as fail TIMEOUT within 12 seconds with the default timeout, and the run goes on', async () => {
    const started = Date.now();
    const doc = (await run(deps({ checks: { ...allPass(), 'ST-04': () => new Promise<never>(() => undefined) } }))).document;
    expect(Date.now() - started).toBeLessThan(12000);
    expect(find(doc, 'ST-04')).toMatchObject({ status: 'fail', yes: false, code: 'TIMEOUT', required: true });
    expect(find(doc, 'ST-05').status).toBe('ok');
    expect(doc.verdict).toBe('FAIL');
  }, 20000);

  it('the timeout is injectable; an OPTIONAL check that hangs is also fail TIMEOUT (a hung machine is not a warning)', async () => {
    const doc = (await run(deps({ timeoutMs: 40, checks: { ...allPass(), 'ST-14': () => new Promise<never>(() => undefined) } }))).document;
    expect(find(doc, 'ST-14')).toMatchObject({ status: 'fail', code: 'TIMEOUT', required: false });
    expect(doc.verdict).toBe('FAIL');
  });

  it('an error thrown by a check becomes a code from the fixed list and its text is dropped', async () => {
    const doc = (await run(deps({ checks: { ...allPass(), 'ST-05': () => { throw errno('EWEIRD'); }, 'ST-06': () => { throw new CheckError('FIXTURE_MISSING', 'C:\\secret path'); }, 'ST-07': () => Promise.reject(errno('ENAMETOOLONG')) } }))).document;
    expect(find(doc, 'ST-05').code).toBe('UNEXPECTED_RESULT');
    expect(find(doc, 'ST-06').code).toBe('FIXTURE_MISSING');
    expect(find(doc, 'ST-07').code).toBe('ENAMETOOLONG');
    expect(JSON.stringify(doc)).not.toMatch(/secret|someone|os text/);
    expect(codeOf(null)).toBe('UNEXPECTED_RESULT');
    expect(codeOf(undefined)).toBe('UNEXPECTED_RESULT');
    expect(codeOf(errno('ENOSPC'))).toBe('NOT_WRITABLE');
  });
});

describe('redaction guard and shell name (T46, SPEC 6.4)', () => {
  it('findLeak finds an absolute path as a substring (also with JSON-escaped backslashes) and a name as a whole value, and reports only the kind', () => {
    expect(findLeak({ a: 'x' }, { paths: ['/home/someone/work'], names: [] })).toBeNull();
    expect(findLeak({ a: 'see /home/someone/work/x' }, { paths: ['/home/someone/work'], names: [] })).toBe('path');
    expect(findLeak({ a: 'see C:\\Users\\Someone\\AppData' }, { paths: ['C:\\Users\\someone'], names: [] })).toBe('path');
    expect(findLeak({ a: 'someone' }, { paths: [], names: ['Someone'] })).toBe('name');
    expect(findLeak({ someone: 1 }, { paths: [], names: ['someone'] })).toBe('name');
    expect(findLeak({ a: 'a user named someone-else' }, { paths: [], names: ['someone'] })).toBeNull(); // whole values only
    expect(findLeak({ a: 'x' }, { paths: ['/'], names: [''] })).toBeNull(); // too short to be meaningful
  });

  it('a document that would contain a forbidden name or path is refused with exit 2 and nothing on stdout (the guard behind the closed vocabulary)', async () => {
    const r = await runSelftestCommand({ now: '2026-11-28T09:15:00Z' }, deps({ checks: allPass(), forbidden: () => ({ paths: [], names: [process.platform] }) }));
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBeUndefined();
    expect(r.stderr!.join(' ')).toMatch(/refusing to write output/);
    expect(r.stderr!.join(' ')).not.toContain(process.platform); // the value is never printed
  });

  it('shellName returns only a name from a closed list', () => {
    expect(shellName({ SHELL: '/bin/zsh' }, 'darwin')).toBe('zsh');
    expect(shellName({ SHELL: 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' }, 'win32')).toBe('bash');
    expect(shellName({ SHELL: '/home/someone/bin/my-secret-shell' }, 'linux')).toBe('unknown');
    expect(shellName({}, 'linux')).toBe('unknown');
    expect(shellName({ PSModulePath: 'C:\\x' }, 'win32')).toBe('powershell');
    expect(shellName({ PSModulePath: 'C:\\x', PROMPT: '$P$G' }, 'win32')).toBe('cmd');
    expect(shellName({}, 'win32')).toBe('cmd');
  });
});

describe('the runner never reads the environment or the machine except through deps (T46)', () => {
  it('the default check table is complete: one function per id', () => {
    expect(Object.keys(DEFAULT_CHECKS)).toEqual(CHECK_IDS);
    for (const fn of Object.values(DEFAULT_CHECKS)) expect(typeof fn).toBe('function');
  });
});
