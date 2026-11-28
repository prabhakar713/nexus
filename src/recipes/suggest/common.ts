import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Proposal, Site, SiteBuilder, TextEdit } from '../../core/edit.js';
import { declarationsOf, resolveExpression, staticString } from '../../core/binding.js';

/** Shared helpers for the T37 suggestion analysers. Pure: no file system, no environment. */

export const eolOf = (text: string): '\n' | '\r\n' => (text.includes('\r\n') ? '\r\n' : '\n');
export const toEol = (s: string, eol: '\n' | '\r\n'): string => (eol === '\n' ? s : s.replace(/\n/g, eol));

/** The whitespace between the start of the line and `pos`, or null when something else shares the line before `pos`. */
export function indentBefore(text: string, pos: number): string | null {
  let s = pos;
  while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
  return s === 0 || text[s - 1] === '\n' ? text.slice(s, pos) : null;
}

/** A REVIEW site with a proposal (or without, when `proposal` is undefined). The site carries no edits. */
export function review(b: SiteBuilder, reason: string, node: Node, proposal?: Proposal): Site {
  const site = b.left('REVIEW', reason, node);
  if (proposal) site.proposal = proposal;
  return site;
}

export const isTsFile = (file: string): boolean => /\.(ts|tsx|mts|cts)$/.test(file);

/** Node.js built-in module names (Node 24), without the node: prefix. */
export const BUILTIN_MODULES: ReadonlySet<string> = new Set([
  'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel',
  'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2', 'https', 'inspector', 'inspector/promises', 'module', 'net', 'os',
  'path', 'path/posix', 'path/win32', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'repl', 'stream',
  'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers', 'timers/promises', 'tls', 'trace_events', 'tty', 'url',
  'util', 'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

/** The global (undeclared in this file) identifier `name`, resolved by binding. */
export function isGlobalIdentifier(n: Node, name: string): boolean {
  if (!Node.isIdentifier(n) || n.getText() !== name) return false;
  const r = resolveExpression(n);
  return r.kind === 'global' && r.name === name;
}

/** True when the file has an import or export declaration (ES module syntax). */
export function hasEsmSyntax(sf: SourceFile): boolean {
  return sf.getStatements().some((s) => Node.isImportDeclaration(s) || Node.isExportDeclaration(s) || Node.isExportAssignment(s));
}

/** True when a top-level declaration of `name` exists in the file (any kind), or any identifier of that name is declared anywhere (parameters, locals, imports). */
export function declaresName(sf: SourceFile, name: string): boolean {
  for (const id of sf.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id.getText() !== name) continue;
    if (declarationsOf(id).length > 0) return true;
  }
  return false;
}

/** True when any identifier token with this text appears in the node (declaration, property name or use). Used to prove a new local name is free. */
export function mentionsName(container: Node, names: string[]): boolean {
  return container.getDescendantsOfKind(SyntaxKind.Identifier).some((i) => names.includes(i.getText()));
}

/** Offset where a new top-level import or require statement is inserted, with the text to put there (the caller supplies the statement). */
export function importInsertion(sf: SourceFile, statement: string, mode: 'esm' | 'cjs'): TextEdit {
  const text = sf.getFullText();
  const eol = eolOf(text);
  const stmts = sf.getStatements();
  const isDirective = (s: Node): boolean => Node.isExpressionStatement(s) && Node.isStringLiteral(s.getExpression());
  const isRequireStmt = (s: Node): boolean => Node.isVariableStatement(s) && s.getDeclarations().length > 0 && s.getDeclarations().every((d) => {
    const init = d.getInitializer();
    return !!init && Node.isCallExpression(init) && Node.isIdentifier(init.getExpression()) && init.getExpression().getText() === 'require' && staticString(init.getArguments()[0]) !== null;
  });
  let last: Node | undefined;
  for (const s of stmts) {
    if (isDirective(s) && last === undefined) continue;
    const part = mode === 'esm' ? Node.isImportDeclaration(s) || Node.isImportEqualsDeclaration(s) : isRequireStmt(s) || Node.isImportDeclaration(s) || Node.isImportEqualsDeclaration(s);
    if (part) last = s; else break;
  }
  if (last) return { start: last.getEnd(), end: last.getEnd(), text: eol + statement };
  const first = stmts.find((s) => !isDirective(s)) ?? stmts[stmts.length - 1];
  const pos = first ? first.getStart() : text.length;
  const indent = indentBefore(text, pos);
  return { start: pos, end: pos, text: statement + (indent === null ? ' ' : eol + indent) };
}
