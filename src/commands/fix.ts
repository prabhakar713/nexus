import { createInterface } from 'node:readline/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { newAnalysisProject } from '../core/project.js';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { applyEdits, verifyOutsideRanges, verifyReparse, type TextEdit } from '../core/edit.js';
import { assertSafeToWrite, isClean, isGitRepo } from '../core/git.js';
import { writeAtomic } from '../core/safe-write.js';
import { resolveExpression } from '../core/binding.js';

export interface FixCandidate {
  id: string;
  file: string;
  line: number;
  kind: 'buffer-ctor' | 'util-is-error' | 'fs-truncate-fd';
  description: string;
  edit: TextEdit;
}

export interface FixReport {
  schema: 'nexus.fix/1';
  dir: string;
  mode: 'dry-run' | 'write';
  candidates: Array<Omit<FixCandidate, 'edit'> & { applied: boolean }>;
  appliedCount: number;
  skippedCount: number;
}

function findCandidatesInFile(rel: string, sf: SourceFile): FixCandidate[] {
  const out: FixCandidate[] = [];
  let idx = 1;
  const nextId = () => `FIX-${rel.replace(/[^a-zA-Z0-9]/g, '_')}-${idx++}`;

  sf.forEachDescendant((n) => {
    // 1. new Buffer(x) / Buffer(x) -> Buffer.from(x) or Buffer.alloc(n)
    if (Node.isNewExpression(n) || Node.isCallExpression(n)) {
      const expr = n.getExpression();
      if (Node.isIdentifier(expr) && expr.getText() === 'Buffer') {
        const args = n.getArguments();
        if (args.length >= 1 && args.length <= 2) {
          const first = args[0]!;
          const isNumeric = Node.isNumericLiteral(first) || /^(len|size|length|n|bytes)$/i.test(first.getText());
          const replacement = isNumeric && args.length === 1
            ? `Buffer.alloc(${first.getText()})`
            : `Buffer.from(${args.map((a) => a.getText()).join(', ')})`;
          out.push({
            id: nextId(),
            file: rel,
            line: n.getStartLineNumber(),
            kind: 'buffer-ctor',
            description: `Buffer constructor -> ${replacement.split('(')[0]}(...)`,
            edit: { start: n.getStart(), end: n.getEnd(), text: replacement },
          });
        }
      }
    }

    // 2. util.isError(x) -> (x instanceof Error)
    if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'isError') {
        const r = resolveExpression(callee.getExpression());
        if (r.kind === 'module' && r.ref.module === 'util') {
          const args = n.getArguments();
          if (args.length === 1 && !Node.isSpreadElement(args[0]!)) {
            out.push({
              id: nextId(),
              file: rel,
              line: n.getStartLineNumber(),
              kind: 'util-is-error',
              description: 'util.isError(x) -> (x instanceof Error)',
              edit: { start: n.getStart(), end: n.getEnd(), text: `(${args[0]!.getText()} instanceof Error)` },
            });
          }
        }
      }

      // 3. fs.truncate(fd, ...) -> fs.ftruncate(fd, ...) when first arg looks like an fd
      if (Node.isPropertyAccessExpression(callee) && (callee.getName() === 'truncate' || callee.getName() === 'truncateSync')) {
        const r = resolveExpression(callee.getExpression());
        if (r.kind === 'module' && r.ref.module === 'fs') {
          const args = n.getArguments();
          if (args.length >= 1 && /^(fd|fileDescriptor|desc)$/i.test(args[0]!.getText())) {
            const nameNode = callee.getNameNode();
            const replacement = callee.getName() === 'truncate' ? 'ftruncate' : 'ftruncateSync';
            out.push({
              id: nextId(),
              file: rel,
              line: n.getStartLineNumber(),
              kind: 'fs-truncate-fd',
              description: `fs.${callee.getName()}(fd) -> fs.${replacement}(fd)`,
              edit: { start: nameNode.getStart(), end: nameNode.getEnd(), text: replacement },
            });
          }
        }
      }
    }
  });

  return out;
}

export interface RunFixOptions {
  write?: boolean;
  force?: boolean;
  acceptAll?: boolean;
  interactive?: boolean;
  promptFn?: (candidate: FixCandidate) => Promise<boolean>;
}

/**
 * Guided fixer for REVIEW sites that require human judgement (`new Buffer(x)`, `util.isError(x)`, `fs.truncate(fd)`).
 * Dry-run by default; `--write` requires a clean git tree unless `--force`.
 */
export async function runFix(projectDir: string, opts: RunFixOptions = {}): Promise<FixReport> {
  const root = path.resolve(projectDir);
  if (opts.write && !opts.force) {
    assertSafeToWrite(root, false);
  }

  const files = await listSourceFiles(root);
  const project = newAnalysisProject();
  const allCandidates: FixCandidate[] = [];

  for (const rel of files) {
    const abs = path.join(root, rel);
    const read = readSourceFile(abs);
    if (read.status !== 'ok') continue;
    const sf = project.createSourceFile(abs, read.text, { overwrite: true });
    allCandidates.push(...findCandidatesInFile(rel, sf));
  }

  const promptUser = opts.promptFn ?? (async (c: FixCandidate): Promise<boolean> => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const ans = await rl.question(`[REVIEW] ${c.file}:${c.line} — ${c.description}. Apply? [y/N] `);
      return ans.trim().toLowerCase() === 'y';
    } finally {
      rl.close();
    }
  });

  const accepted = new Set<string>();
  for (const c of allCandidates) {
    if (opts.acceptAll) {
      accepted.add(c.id);
    } else if (opts.interactive) {
      if (await promptUser(c)) accepted.add(c.id);
    }
  }

  let appliedCount = 0;
  if (opts.write && accepted.size > 0) {
    const byFile = new Map<string, FixCandidate[]>();
    for (const c of allCandidates) {
      if (!accepted.has(c.id)) continue;
      const list = byFile.get(c.file) ?? [];
      list.push(c);
      byFile.set(c.file, list);
    }

    for (const [rel, list] of byFile) {
      const abs = path.join(root, rel);
      const raw = readFileSync(abs, 'utf8');
      const edits = list.map((c) => c.edit);
      const next = applyEdits(raw, edits);
      if (verifyOutsideRanges(raw, next, edits) !== null) {
        throw new Error(`Post-edit outside-range verification failed for ${rel}`);
      }
      if (verifyReparse(rel, raw, next) !== null) {
        throw new Error(`Post-edit syntax verification failed for ${rel}`);
      }
      writeAtomic(abs, next);
      appliedCount += list.length;
    }
  }

  return {
    schema: 'nexus.fix/1',
    dir: root,
    mode: opts.write ? 'write' : 'dry-run',
    candidates: allCandidates.map(({ edit: _e, ...rest }) => ({
      ...rest,
      applied: Boolean(opts.write && accepted.has(rest.id)),
    })),
    appliedCount,
    skippedCount: allCandidates.length - appliedCount,
  };
}
