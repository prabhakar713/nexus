import { existsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { resolveOut, SafeOutError } from '../core/safe-out.js';
import { buildInventory, type KindOption, type LiteralsOption } from '../inventory/registry.js';
import { FORMATS, guardEgress, renderDocument, type Format } from '../inventory/render.js';
import { CATEGORIES, InventoryError, type Category, type RawItem } from '../inventory/types.js';

/**
 * `nexus inventory <dir>` (T41, SPEC phase 3 section 1.2): a read-only map of what a service exposes, consumes, schedules and needs. Pure of Commander (SPEC 0.4): returns a
 * CommandResult. Exit 0 = produced; 1 = `--fail-on` threshold met; 2 = bad flag, missing directory, invalid package.json, a source file that failed to parse or read,
 * an invalid `--out`, or the egress filter refused (nothing is written or printed in that case). Skipped files lower coverage but never cause exit 2.
 */
export interface InventoryArgs {
  dir: string;
  format?: string;
  out?: string;
  category?: string[];
  kind?: string;
  literals?: string;
  includeTests?: boolean;
  failOn?: string;
  /** Base for a relative `--out` (default process.cwd()). */
  cwd?: string;
  /** TEST ONLY (F1-A34): may add or replace raw items before sorting, for example a poisoned item for the egress filter test. */
  testHook?: (items: RawItem[]) => RawItem[];
}

const fail = (...lines: string[]): CommandResult => ({ exitCode: 2, stderr: lines });
const KINDS: readonly KindOption[] = ['auto', 'service', 'library'];
const LITERALS: readonly LiteralsOption[] = ['safe', 'none'];
const FAIL_ON = ['review', 'unproven', 'none'] as const;

export function runInventory(args: InventoryArgs): CommandResult {
  const format = (args.format ?? 'json') as Format;
  if (!FORMATS.includes(format)) return fail(`--format must be one of: ${FORMATS.join(', ')}`);
  const kind = (args.kind ?? 'auto') as KindOption;
  if (!KINDS.includes(kind)) return fail(`--kind must be one of: ${KINDS.join(', ')}`);
  const literals = (args.literals ?? 'safe') as LiteralsOption;
  if (!LITERALS.includes(literals)) return fail(`--literals must be one of: ${LITERALS.join(', ')}`);
  const failOn = args.failOn ?? 'none';
  if (!(FAIL_ON as readonly string[]).includes(failOn)) return fail(`--fail-on must be one of: ${FAIL_ON.join(', ')}`);
  let categories: Category[] | null = null;
  if (args.category !== undefined && args.category.length > 0) {
    const unknown = args.category.filter((c) => !(CATEGORIES as readonly string[]).includes(c));
    if (unknown.length > 0) return fail(`unknown category ${unknown.map((c) => JSON.stringify(c)).join(', ')}; valid categories: ${CATEGORIES.join(', ')}`);
    categories = [...new Set(args.category)] as Category[];
  }

  if (typeof args.dir !== 'string' || args.dir === '') return fail('a directory argument is required');
  const root = path.resolve(args.cwd ?? process.cwd(), args.dir);
  if (!existsSync(root)) return fail(`directory not found: ${args.dir}`);
  if (!statSync(root).isDirectory()) return fail(`not a directory: ${args.dir}`);

  let outPath: string | undefined;
  if (args.out !== undefined) {
    try { outPath = resolveOut(args.out, { projectDirs: [root], ...(args.cwd === undefined ? {} : { cwd: args.cwd }) }); } catch (e) {
      if (e instanceof SafeOutError) return fail(e.message);
      throw e;
    }
  }

  let built: ReturnType<typeof buildInventory>;
  try {
    built = buildInventory(root, { kind, literals, includeTests: args.includeTests === true, categories, ...(args.testHook === undefined ? {} : { testHook: args.testHook }) });
  } catch (e) {
    if (e instanceof InventoryError) return fail(e.message);
    throw e;
  }
  const { doc, notes } = built;

  const text = renderDocument(doc, format);
  const refusal = guardEgress(doc, text);
  if (refusal !== null) return fail(refusal);

  const stderr = [...notes];
  for (const e of doc.errors) stderr.push(`${e.code === 'PARSE_ERROR' ? 'a source file failed to parse' : e.code === 'READ_ERROR' ? 'a source file could not be read' : 'a source file could not be analysed'}: ${e.file} (${e.code})`);

  let exitCode: 0 | 1 | 2 = 0;
  if (doc.errors.length > 0) exitCode = 2;
  else if (failOn === 'review' && doc.items.some((i) => i.confidence !== 'SAFE')) exitCode = 1;
  else if (failOn === 'unproven' && doc.items.some((i) => i.confidence === 'UNPROVEN')) exitCode = 1;
  if (exitCode === 1) stderr.push(`--fail-on ${failOn}: ${doc.items.filter((i) => (failOn === 'review' ? i.confidence !== 'SAFE' : i.confidence === 'UNPROVEN')).length} item(s) at or above the threshold`);

  const summary = { filesScanned: doc.coverage.files.total };
  if (outPath !== undefined) {
    const wrote = { wrote: outPath, format, items: doc.items.length, verdict: doc.verdict, complete: doc.complete };
    // `wrote` is the path the operator typed (never service data), and a long temp path can look like a base64 run: the check covers the other fields, which come from the document.
    const check = egressCheck({ format: wrote.format, items: wrote.items, verdict: wrote.verdict, complete: wrote.complete }, { mode: 'strict' });
    if (!check.ok) return fail(egressRefusal(check));
    try { writeFileSync(outPath, text, { flag: 'wx' }); } catch (e) {
      return fail(`cannot write the output file: ${(e as NodeJS.ErrnoException).code ?? 'error'}`);
    }
    return { exitCode, stdout: wrote, stderr, summary };
  }
  return format === 'json' ? { exitCode, stdout: doc, stderr, summary } : { exitCode, stdoutText: text, stderr, summary };
}
