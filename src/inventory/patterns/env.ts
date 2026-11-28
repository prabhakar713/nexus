import { Node, SyntaxKind, type BindingElement, type Identifier } from 'ts-morph';
import { resolveIdentifier } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import { unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Environment variable NAMES (T41, SPEC phase 3 section 1.4 "Env var sites"). Never a value, never a default.
 * Sites: `process.env.NAME`, `process.env['NAME']`, `const { A, B = 'x' } = process.env`, `'NAME' in process.env`, and the same through a const alias
 * (`const env = process.env`, `const { env } = process`). `process.env[expr]` with an unresolvable expr is UNPROVEN `computed-property`; `process.env` used as a
 * whole value (passed, spread, `Object.keys`) is UNPROVEN `env-object-escape`. `import.meta.env` and `Deno.env` are ignored. `process` must be the global (binding-aware).
 * Second-hand only in the sense of SPEC 0.8: process.env is a Node.js built-in, no third-party call shape is involved.
 */
/** Names that may be copied: identifier-like, with dots and dashes allowed (some platforms use them), at most 128 characters. */
const ENV_LIKE = /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/;
const OBJECT_MEMBERS = new Set(['hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toString', 'toLocaleString', 'valueOf', 'constructor', '__proto__']);

function isProcess(ctx: FileCtx, node: Node): boolean {
  const e = unwrapExpression(node);
  if (!Node.isIdentifier(e) || e.getText() !== 'process') return false;
  const r = resolveIdentifier(e as Identifier);
  return r.kind === 'global' || (r.kind === 'module' && r.ref.module === 'process' && r.ref.imported === null);
}

/** The expression is the process.env object itself, or a const alias of it. */
function envAliases(ctx: FileCtx): Set<Node> {
  const aliases = new Set<Node>();
  for (const d of ctx.all(SyntaxKind.VariableDeclaration)) {
    if (!Node.isVariableDeclaration(d)) continue;
    const init = d.getInitializer();
    if (init === undefined || ctx.isAssigned(d)) continue;
    const name = d.getNameNode();
    const u = unwrapExpression(init);
    if (Node.isIdentifier(name) && Node.isPropertyAccessExpression(u) && u.getName() === 'env' && isProcess(ctx, u.getExpression())) aliases.add(d);
    // const { env } = process  /  const { env: e } = process
    if (Node.isObjectBindingPattern(name) && isProcess(ctx, u)) {
      for (const el of name.getElements()) {
        const key = el.getPropertyNameNode()?.getText() ?? el.getNameNode().getText();
        if (key === 'env' && Node.isIdentifier(el.getNameNode())) aliases.add(el);
      }
    }
  }
  return aliases;
}

function declOf(id: Node): Node | undefined {
  return id.getSymbol()?.getDeclarations().find((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d));
}

/** Climb out of parentheses, `!` and `as` wrappers. */
function outer(n: Node): Node {
  let cur = n;
  for (;;) {
    const p = cur.getParent();
    if (p !== undefined && (Node.isParenthesizedExpression(p) || Node.isNonNullExpression(p) || Node.isAsExpression(p) || Node.isSatisfiesExpression(p))) cur = p; else return cur;
  }
}

function hasDefaultAt(node: Node): boolean {
  const o = outer(node);
  const p = o.getParent();
  if (p === undefined || !Node.isBinaryExpression(p)) return false;
  const op = p.getOperatorToken().getKind();
  return (op === SyntaxKind.BarBarToken || op === SyntaxKind.QuestionQuestionToken) && p.getLeft() === o;
}

export const env: PatternModule = {
  id: 'env',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: [],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    const aliases = envAliases(ctx);
    const aliasNames = new Set<string>();
    for (const a of aliases) {
      if (Node.isVariableDeclaration(a)) aliasNames.add(a.getName());
      else if (Node.isBindingElement(a)) aliasNames.add(a.getNameNode().getText());
    }
    // Every occurrence of the env object: `process.env` and uses of an alias.
    const occurrences: Node[] = [];
    for (const pa of ctx.all(SyntaxKind.PropertyAccessExpression)) {
      if (Node.isPropertyAccessExpression(pa) && pa.getName() === 'env' && isProcess(ctx, pa.getExpression())) {
        const parent = pa.getParent();
        // the initializer of an alias declaration is not a use of its own
        if (parent !== undefined && Node.isVariableDeclaration(parent) && aliases.has(parent)) continue;
        occurrences.push(pa);
      }
    }
    if (aliasNames.size > 0) {
      for (const id of ctx.all(SyntaxKind.Identifier)) {
        if (!Node.isIdentifier(id) || !aliasNames.has(id.getText())) continue;
        const d = declOf(id);
        if (d === undefined || !aliases.has(d)) continue;
        if (Node.isVariableDeclaration(d) && d.getNameNode() === id) continue;
        if (Node.isBindingElement(d) && d.getNameNode() === id) continue;
        // `x.env` style property names are not uses of the alias
        const p = id.getParent();
        if (p !== undefined && Node.isPropertyAccessExpression(p) && p.getNameNode() === id) continue;
        if (p !== undefined && Node.isPropertyAssignment(p) && p.getNameNode() === id) continue;
        occurrences.push(id);
      }
    }
    const add = (line: number, name: string | null, hasDefault: boolean | null, unproven?: 'computed-property' | 'env-object-escape'): void => {
      if (name !== null && !ENV_LIKE.test(name)) {
        // a static key that is not shaped like an environment variable name is not copied (SL-1): the site is kept, the text is not
        out.push(makeItem('env-var', 'process-env', ctx.file, line, { name: null, hasDefault }, { confidence: 'REVIEW', reason: 'redacted-literal' }));
        return;
      }
      out.push(makeItem('env-var', 'process-env', ctx.file, line, { name, hasDefault }, unproven === undefined ? {} : { confidence: 'UNPROVEN', reason: unproven }));
    };
    for (const occ of occurrences) {
      const o = outer(occ);
      const parent = o.getParent();
      if (parent === undefined) continue;
      if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === o) {
        const name = parent.getName();
        if (OBJECT_MEMBERS.has(name)) add(occ.getStartLineNumber(), null, null, 'env-object-escape');
        else add(parent.getNameNode().getStartLineNumber(), name, hasDefaultAt(parent));
        continue;
      }
      if (Node.isElementAccessExpression(parent) && parent.getExpression() === o) {
        const arg = parent.getArgumentExpression();
        const name = ctx.strOf(arg);
        const line = arg === undefined ? parent.getStartLineNumber() : arg.getStartLineNumber();
        if (name === null) add(line, null, null, 'computed-property'); else add(line, name, hasDefaultAt(parent));
        continue;
      }
      if (Node.isVariableDeclaration(parent) && parent.getInitializer() === o && Node.isObjectBindingPattern(parent.getNameNode())) {
        for (const el of (parent.getNameNode() as import('ts-morph').ObjectBindingPattern).getElements() as BindingElement[]) {
          const line = el.getStartLineNumber();
          if (el.getDotDotDotToken() !== undefined) { add(line, null, null, 'env-object-escape'); continue; }
          const keyNode = el.getPropertyNameNode();
          if (keyNode !== undefined && Node.isComputedPropertyName(keyNode)) { add(line, null, null, 'computed-property'); continue; }
          const key = keyNode === undefined ? el.getNameNode().getText() : Node.isStringLiteral(keyNode) || Node.isNoSubstitutionTemplateLiteral(keyNode) ? keyNode.getLiteralValue() : keyNode.getText();
          add(line, key, el.getInitializer() !== undefined);
        }
        continue;
      }
      if (Node.isBinaryExpression(parent) && parent.getOperatorToken().getKind() === SyntaxKind.InKeyword && parent.getRight() === o) {
        const name = ctx.strOf(parent.getLeft());
        if (name !== null) { add(parent.getStartLineNumber(), name, false); continue; }
      }
      add(occ.getStartLineNumber(), null, null, 'env-object-escape');
    }
    return out;
  },
};
