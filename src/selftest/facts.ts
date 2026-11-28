import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { sha256Hex } from '../core/canonical.js';
import { newAnalysisProject } from '../core/project.js';
import { readLockfile } from '../core/lockfile.js';
import { scanProject } from '../scanner/index.js';
import { detectInDir } from '../detect/index.js';
import { planProject } from '../commands/project-plan.js';
import { buildReport } from '../commands/report.js';
import { analyseLockfile } from '../commands/deps.js';
import { runRecipes } from '../core/runner.js';
import { TARGET_MAJOR } from '../core/target.js';

/**
 * The facts the selftest compares with data/selftest/expected.json (T46). Each function is READ-ONLY on the folder it is given and
 * returns plain data with no path and no source text, so the same function builds expected.json (test/selftest-fixture.test.ts regenerates it) and
 * checks a Windows machine against it. Expected values come from the engine, never from a hand-written number (RISKS R-11).
 */

/** The synthetic service the selftest copies to a temp folder (paths relative to data/selftest). */
export const SERVICE_FILES = { 'package.json': 'package.json', 'package-lock.json': 'package-lock.json', 'src/server.js': 'src/server.js' } as const;
export const LOCKFILE_V1_FILES = { 'package.json': 'lockfile-v1/package.json', 'package-lock.json': 'lockfile-v1/package-lock.json' } as const;
/** Recipes the dry run and the idempotency run use; each rewrites one SAFE site of the fixture. */
export const SELFTEST_RECIPES = ['nexus.util-is-array', 'nexus.util-is-buffer', 'nexus.fs-access-constants'] as const;
export const FROM_MAJOR = 18;
export const TO_MAJOR = TARGET_MAJOR;
export const EXPECTED_FILE = 'expected.json';
/** Files of the fixture folder that are not part of the hashed set (the file that holds the hashes, and a git attribute file packers may drop). */
const NOT_HASHED = new Set([EXPECTED_FILE, '.gitattributes']);

export interface ExpectedFixture {
  schema: 1;
  kind: 'nexus-selftest-expected';
  /** sha256 of every fixture file (relative path with "/") except expected.json. */
  files: Record<string, string>;
  /** Number of call expressions the parser finds in src/server.js. */
  parser: { calls: number };
  scan: { frameworks: string[]; packageManager: string | null; nodeMajors: number[]; lockfileVersion: number };
  detect: { findings: Array<{ ruleId: string; file: string; line: number }>; verdict: string };
  /** Rule ids the plan must include (a subset: later rule additions do not break the check). */
  plan: { status: string; current: number | null; rungMajors: number[]; includesRuleIds: string[] };
  /** Dry run of SELFTEST_RECIPES: edits and files, and the sha256 of every service file after a (temp copy) write. */
  run: { recipes: string[]; edits: number; changed: Array<{ file: string; edits: number }>; afterFiles: Record<string, string> };
  report: { register: string[] };
  inventory: { routes: number };
  lockfileV1: { lockfileVersion: number; partial: boolean; packages: number; missing: string[] };
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** sha256 of every regular file under `dir` (relative path with "/"), skipping the names in `skip`. */
export function hashTree(dir: string, skip: ReadonlySet<string> = new Set()): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (abs: string, rel: string): void => {
    for (const name of readdirSync(abs).sort(byCodeUnit)) {
      const childAbs = path.join(abs, name);
      const childRel = rel === '' ? name : `${rel}/${name}`;
      const st = statSync(childAbs);
      if (st.isDirectory()) visit(childAbs, childRel);
      else if (st.isFile() && !skip.has(childRel)) out[childRel] = sha256Hex(readFileSync(childAbs));
    }
  };
  visit(dir, '');
  return out;
}

export const hashFixtureFolder = (fixtureDir: string): Record<string, string> => hashTree(fixtureDir, NOT_HASHED);

/** Number of call expressions in a source text, parsed by the same project factory the engine uses. */
export function parserCalls(fileName: string, text: string): number {
  const sf = newAnalysisProject().createSourceFile('/' + fileName, text, { overwrite: true });
  return sf.getDescendantsOfKind(SyntaxKind.CallExpression).length;
}

const ROUTE_METHODS = new Set(['get', 'post', 'put', 'delete', 'patch', 'head', 'options', 'all']);
const ROUTE_OWNERS = new Set(['app', 'router']);

/**
 * A deliberately small route counter for ST-12: `app.get('/x', ...)` and `router.post('/x', ...)` with a string literal first argument.
 * It stands in for the full `nexus inventory` (another task) so this check needs nothing but the parser; counts only, never the paths.
 */
export function countRoutes(text: string): number {
  const sf = newAnalysisProject().createSourceFile('/routes.js', text, { overwrite: true });
  let n = 0;
  for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) continue;
    const owner = callee.getExpression();
    if (!Node.isIdentifier(owner) || !ROUTE_OWNERS.has(owner.getText()) || !ROUTE_METHODS.has(callee.getName())) continue;
    const first = call.getArguments()[0];
    if (first && (Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first))) n++;
  }
  return n;
}

export async function scanFacts(dir: string): Promise<ExpectedFixture['scan']> {
  const s = await scanProject(dir);
  const lock = readLockfile(dir);
  return {
    frameworks: [...s.frameworks].sort(byCodeUnit),
    packageManager: s.packageManager,
    nodeMajors: [...s.upgrade.declaredMajors].sort((a, b) => a - b),
    lockfileVersion: lock.lockfileVersion,
  };
}

export async function detectFacts(dir: string): Promise<ExpectedFixture['detect']> {
  const d = await detectInDir(dir);
  return { findings: d.findings.map((f) => ({ ruleId: f.ruleId, file: f.file.split(path.sep).join('/'), line: f.line })), verdict: d.verdict };
}

export async function planFacts(dir: string): Promise<{ status: string; current: number | null; rungMajors: number[]; ruleIds: string[] }> {
  const p = await planProject(dir);
  return { status: p.status, current: p.current, rungMajors: p.rungs.map((r) => r.major), ruleIds: p.detectRules.map((r) => r.id).sort(byCodeUnit) };
}

export async function runFacts(dir: string, write: boolean): Promise<{ mode: string; errors: number; edits: number; changed: Array<{ file: string; edits: number }> }> {
  // write only ever happens on a temp copy (write: true needs force because the copy is not a git work tree).
  const r = await runRecipes(dir, [...SELFTEST_RECIPES], { write, force: write });
  return { mode: r.mode, errors: r.errors.length, edits: r.totalEdits, changed: r.changed.map((c) => ({ file: c.file.split(path.sep).join('/'), edits: c.edits })) };
}

export async function reportIds(dir: string): Promise<string[]> {
  const r = await buildReport(dir, FROM_MAJOR, TO_MAJOR);
  return r.register.map((x) => x.id);
}

export function lockfileV1Facts(dir: string): ExpectedFixture['lockfileV1'] {
  const r = analyseLockfile(dir, TO_MAJOR);
  return { lockfileVersion: r.lockfileVersion, partial: r.partial, packages: r.packageCount, missing: [...r.missing].sort(byCodeUnit) };
}

/**
 * Builds expected.json for the fixture folder. READ-ONLY on `fixtureDir`: every fact is computed on temp copies the caller makes
 * (`makeCopy(label, files)` copies the listed fixture files, the same set the selftest copies at run time, and returns the new folder).
 */
export async function buildExpected(fixtureDir: string, makeCopy: (label: string, files: Readonly<Record<string, string>>) => string): Promise<ExpectedFixture> {
  const serverText = readFileSync(path.join(fixtureDir, 'src', 'server.js'), 'utf8');
  const svc = makeCopy('svc', SERVICE_FILES);
  const detect = await detectFacts(svc);
  const plan = await planFacts(svc);
  const dry = await runFacts(svc, false);
  const writeCopy = makeCopy('write', SERVICE_FILES);
  await runFacts(writeCopy, true);
  return {
    schema: 1,
    kind: 'nexus-selftest-expected',
    files: hashFixtureFolder(fixtureDir),
    parser: { calls: parserCalls('server.js', serverText) },
    scan: await scanFacts(svc),
    detect,
    plan: { status: plan.status, current: plan.current, rungMajors: plan.rungMajors, includesRuleIds: [...new Set(detect.findings.map((f) => f.ruleId))].sort(byCodeUnit) },
    run: { recipes: [...SELFTEST_RECIPES], edits: dry.edits, changed: dry.changed, afterFiles: hashTree(writeCopy) },
    report: { register: await reportIds(svc) },
    inventory: { routes: countRoutes(serverText) },
    lockfileV1: lockfileV1Facts(makeCopy('lockv1', LOCKFILE_V1_FILES)),
  };
}

export function loadExpected(fixtureDir: string): ExpectedFixture {
  return JSON.parse(readFileSync(path.join(fixtureDir, EXPECTED_FILE), 'utf8')) as ExpectedFixture;
}
