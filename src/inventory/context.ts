import {
  Node, SyntaxKind,
  type ArrayLiteralExpression, type CallExpression, type Identifier, type ObjectLiteralExpression, type SourceFile, type VariableDeclaration,
} from 'ts-morph';
import { resolveExpression, resolveIdentifier, staticString, type Confidence } from '../core/p3-compat.js';
import type { PathRes } from './build.js';

/**
 * Per-file analysis context for the pattern modules (T41, SPEC phase 3 section 1.6).
 * Everything here is a pure function of ONE parsed file (the project is in memory; nothing is imported or executed, decision D10 of NEXUS).
 *
 * The core idea is `symbolOf(expr)`: a symbolic description "this value is `<module>` followed by member accesses, calls and constructions",
 * built on the binding proofs of binding.ts (an identifier is linked to an import or require of a module through the symbol table, never by
 * name matching in text). `express()` is `{ module: 'express', steps: [call] }`, `new Kafka(...).consumer(...)` is
 * `{ module: 'kafkajs', steps: [.Kafka, new, .consumer, call] }`, whatever local variables the value passed through (const, or never reassigned).
 */
export type Step = { t: 'prop'; name: string } | { t: 'call' } | { t: 'new' };

export interface Sym {
  /** The module specifier as written (`mysql2/promise`, `@koa/router`), without the node: prefix. */
  module: string;
  steps: Step[];
  /** The call and new expressions among the steps, in order (to read their arguments). */
  nodes: Node[];
  confidence: Confidence;
}

/** `.Router()` for express.Router(), `()` for express(), `.Kafka!.consumer()` for new Kafka().consumer() (`!` marks a construction). */
export function shapeOf(sym: Sym): string {
  return sym.steps.map((s) => (s.t === 'prop' ? '.' + s.name : s.t === 'call' ? '()' : '!')).join('');
}

/** Package name of a module specifier: `mysql2/promise` -> `mysql2`, `@koa/router` -> `@koa/router`, `node:http` -> `http`. */
export function pkgOf(spec: string): string {
  const s = spec.replace(/^node:/, '');
  const parts = s.split('/');
  return s.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

const isRelativeSpec = (s: string): boolean => s.startsWith('.') || s.startsWith('/');

export interface ImportRec {
  /** Specifier as written. */
  module: string;
  pkg: string;
  /** Line of the import declaration or of the require call. */
  line: number;
}

/** Piece of a path-like expression: a static string, or null for something dynamic. */
type Piece = string | null;

const MAX_DEPTH = 8;

function unwrap(n: Node): Node {
  let cur = n;
  for (;;) {
    if (Node.isParenthesizedExpression(cur) || Node.isNonNullExpression(cur) || Node.isAsExpression(cur) || Node.isSatisfiesExpression(cur) || Node.isTypeAssertion(cur) || Node.isAwaitExpression(cur)) cur = cur.getExpression();
    else return cur;
  }
}
export { unwrap as unwrapExpression };

/** Declarations written in this file for an identifier (default-library and expando noise removed, as binding.ts does). */
function declsOf(id: Node): Node[] {
  return (id.getSymbol()?.getDeclarations() ?? []).filter((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d));
}

const ASSIGN_OPS = new Set<SyntaxKind>([
  SyntaxKind.EqualsToken, SyntaxKind.PlusEqualsToken, SyntaxKind.MinusEqualsToken, SyntaxKind.AsteriskEqualsToken, SyntaxKind.SlashEqualsToken,
  SyntaxKind.BarBarEqualsToken, SyntaxKind.AmpersandAmpersandEqualsToken, SyntaxKind.QuestionQuestionEqualsToken,
]);

export interface FileCtx {
  /** Relative, "/"-separated. */
  readonly file: string;
  readonly sf: SourceFile;
  /** Nodes a pattern module recognised with a PROVEN receiver; http-unproven reports the route-like calls nobody claimed. */
  readonly claimed: Set<Node>;
  /** All descendants of a kind, in document order (cached). */
  all<T extends Node>(kind: SyntaxKind): T[];
  calls(): CallExpression[];
  symbolOf(expr: Node | undefined): Sym | null;
  /** The identifier is an undeclared name (a global such as `process` or `setInterval`). */
  isGlobal(id: Node, name?: string): boolean;
  /** Static string value of an expression (a literal, a const that holds one, concatenations and templates of those), else null. */
  strOf(expr: Node | undefined): string | null;
  numOf(expr: Node | undefined): number | null;
  /** The initializer of a variable that is never reassigned, for an identifier; undefined otherwise. */
  constInitOf(id: Node): Node | undefined;
  /** Resolve an expression to an object literal (directly or through a const). */
  objectOf(expr: Node | undefined): ObjectLiteralExpression | undefined;
  arrayOf(expr: Node | undefined): ArrayLiteralExpression | undefined;
  /** Function-like node for an inline function or an identifier bound to a function in this file. */
  functionOf(expr: Node | undefined): Node | undefined;
  pathOf(expr: Node | undefined): PathRes;
  /** One PathRes per element of an array of paths, or a single one. */
  pathsOf(expr: Node | undefined): PathRes[];
  /** Named property of an object literal: its value node (the identifier itself for a shorthand), or undefined. `spread` is true when the literal has a spread. */
  prop(obj: ObjectLiteralExpression, name: string): { value: Node | undefined; node: Node } | undefined;
  hasSpread(obj: ObjectLiteralExpression): boolean;
  imports(): ImportRec[];
  importsPackage(...pkgs: string[]): boolean;
  /** Line of the name token of a call (`get` in `app.get(...)`), the argument of an element access, or the node start. */
  nameLine(callee: Node): number;
  isAssigned(decl: Node): boolean;
}

export function createFileCtx(file: string, sf: SourceFile): FileCtx {
  const byKind = new Map<SyntaxKind, Node[]>();
  let assigned: Set<Node> | undefined;
  let importList: ImportRec[] | undefined;

  const all = <T extends Node>(kind: SyntaxKind): T[] => {
    let list = byKind.get(kind);
    if (list === undefined) { list = sf.getDescendantsOfKind(kind); byKind.set(kind, list); }
    return list as T[];
  };

  const assignedSet = (): Set<Node> => {
    if (assigned !== undefined) return assigned;
    const set = new Set<Node>();
    const mark = (n: Node): void => {
      const e = unwrap(n);
      if (Node.isIdentifier(e)) { const d = declsOf(e)[0]; if (d !== undefined) set.add(d); }
    };
    for (const b of all(SyntaxKind.BinaryExpression)) if (Node.isBinaryExpression(b) && ASSIGN_OPS.has(b.getOperatorToken().getKind())) mark(b.getLeft());
    for (const u of all(SyntaxKind.PrefixUnaryExpression)) if (Node.isPrefixUnaryExpression(u) && (u.getOperatorToken() === SyntaxKind.PlusPlusToken || u.getOperatorToken() === SyntaxKind.MinusMinusToken)) mark(u.getOperand());
    for (const u of all(SyntaxKind.PostfixUnaryExpression)) if (Node.isPostfixUnaryExpression(u)) mark(u.getOperand());
    assigned = set;
    return set;
  };
  const isAssigned = (decl: Node): boolean => assignedSet().has(decl);

  const varDecl = (id: Node): VariableDeclaration | undefined => {
    const d = declsOf(id)[0];
    return d !== undefined && Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode()) ? d : undefined;
  };

  const constInitOf = (id: Node): Node | undefined => {
    if (!Node.isIdentifier(id)) return undefined;
    const d = varDecl(id);
    if (d === undefined || isAssigned(d)) return undefined;
    return d.getInitializer();
  };

  const isGlobal = (id: Node, name?: string): boolean => {
    const e = unwrap(id);
    if (!Node.isIdentifier(e)) return false;
    if (name !== undefined && e.getText() !== name) return false;
    return resolveIdentifier(e as Identifier).kind === 'global';
  };

  /** `this.name` -> the single value assigned to it in the enclosing class (a field initializer, or exactly one `this.name = value`). */
  const thisMember = (n: Node, name: string, depth: number): Sym | null => {
    const cls = n.getFirstAncestor((a) => Node.isClassDeclaration(a) || Node.isClassExpression(a));
    if (cls === undefined) return null;
    const candidates: Node[] = [];
    for (const p of cls.getDescendantsOfKind(SyntaxKind.PropertyDeclaration)) {
      if (p.getName() === name && p.getInitializer() !== undefined) candidates.push(p.getInitializer()!);
    }
    for (const b of cls.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
      if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
      const left = unwrap(b.getLeft());
      if (Node.isPropertyAccessExpression(left) && left.getExpression().getKind() === SyntaxKind.ThisKeyword && left.getName() === name) candidates.push(b.getRight());
    }
    return candidates.length === 1 ? symbolOf(candidates[0], depth + 1) : null;
  };

  const mk = (module: string, imported: string | null, confidence: Confidence): Sym => ({
    module: module.replace(/^node:/, ''),
    steps: imported === null ? [] : [{ t: 'prop', name: imported }],
    nodes: [],
    confidence,
  });

  function symbolOf(expr: Node | undefined, depth = 0): Sym | null {
    if (expr === undefined || depth > MAX_DEPTH) return null;
    const e = unwrap(expr);
    if (Node.isIdentifier(e)) {
      const r = resolveIdentifier(e, 0);
      if (r.kind === 'module') return mk(r.ref.module, r.ref.imported, r.ref.confidence);
      if (r.kind !== 'local') return null;
      const d = varDecl(e);
      if (d === undefined || isAssigned(d)) return null;
      return symbolOf(d.getInitializer(), depth + 1);
    }
    if (Node.isPropertyAccessExpression(e)) {
      const obj = unwrap(e.getExpression());
      const base = obj.getKind() === SyntaxKind.ThisKeyword ? thisMember(e, e.getName(), depth) : symbolOf(obj, depth + 1);
      if (obj.getKind() === SyntaxKind.ThisKeyword) return base;
      return base === null ? null : { ...base, steps: [...base.steps, { t: 'prop', name: e.getName() }] };
    }
    if (Node.isElementAccessExpression(e)) {
      const name = staticString(e.getArgumentExpression());
      const base = symbolOf(e.getExpression(), depth + 1);
      return base === null || name === null ? null : { ...base, steps: [...base.steps, { t: 'prop', name }] };
    }
    if (Node.isCallExpression(e)) {
      const r = resolveExpression(e);
      if (r.kind === 'module') return mk(r.ref.module, r.ref.imported, r.ref.confidence);
      const callee = symbolOf(e.getExpression(), depth + 1);
      return callee === null ? null : { ...callee, steps: [...callee.steps, { t: 'call' }], nodes: [...callee.nodes, e] };
    }
    if (Node.isNewExpression(e)) {
      const callee = symbolOf(e.getExpression(), depth + 1);
      return callee === null ? null : { ...callee, steps: [...callee.steps, { t: 'new' }], nodes: [...callee.nodes, e] };
    }
    return null;
  }

  function pieces(expr: Node | undefined, depth: number): Piece[] {
    if (expr === undefined || depth > MAX_DEPTH) return [null];
    const e = unwrap(expr);
    if (Node.isStringLiteral(e) || Node.isNoSubstitutionTemplateLiteral(e)) return [e.getLiteralValue()];
    if (Node.isTemplateExpression(e)) {
      const out: Piece[] = [e.getHead().getLiteralText()];
      for (const span of e.getTemplateSpans()) {
        out.push(...pieces(span.getExpression(), depth + 1));
        out.push(span.getLiteral().getLiteralText());
      }
      return out;
    }
    if (Node.isBinaryExpression(e) && e.getOperatorToken().getKind() === SyntaxKind.PlusToken) return [...pieces(e.getLeft(), depth + 1), ...pieces(e.getRight(), depth + 1)];
    if (Node.isIdentifier(e)) {
      const init = constInitOf(e);
      return init === undefined ? [null] : pieces(init, depth + 1);
    }
    return [null];
  }

  const strOf = (expr: Node | undefined): string | null => {
    const p = pieces(expr, 0);
    return p.every((x) => x !== null) ? (p as string[]).join('') : null;
  };

  function numOf(expr: Node | undefined, depth = 0): number | null {
    if (expr === undefined || depth > MAX_DEPTH) return null;
    const e = unwrap(expr);
    if (Node.isNumericLiteral(e)) return e.getLiteralValue();
    if (Node.isPrefixUnaryExpression(e) && e.getOperatorToken() === SyntaxKind.MinusToken) { const v = numOf(e.getOperand(), depth + 1); return v === null ? null : -v; }
    if (Node.isIdentifier(e)) { const init = constInitOf(e); return init === undefined ? null : numOf(init, depth + 1); }
    if (Node.isBinaryExpression(e)) {
      const a = numOf(e.getLeft(), depth + 1);
      const b = numOf(e.getRight(), depth + 1);
      if (a === null || b === null) return null;
      switch (e.getOperatorToken().getKind()) {
        case SyntaxKind.AsteriskToken: return a * b;
        case SyntaxKind.PlusToken: return a + b;
        case SyntaxKind.MinusToken: return a - b;
        default: return null;
      }
    }
    return null;
  }

  const pathOf = (expr: Node | undefined): PathRes => {
    if (expr === undefined) return { kind: 'dynamic' };
    const e = unwrap(expr);
    if (e.getKind() === SyntaxKind.RegularExpressionLiteral) return { kind: 'dynamic' };
    const p = pieces(e, 0);
    if (p.every((x) => x !== null)) return { kind: 'static', value: (p as string[]).join('') };
    const first = p[0];
    if (first === null || first === undefined || !first.startsWith('/')) return { kind: 'dynamic' };
    let text = '';
    let lastDynamic = false;
    for (const piece of p) {
      if (piece === null) {
        if (lastDynamic) continue;
        if (!text.endsWith('/')) text += '/';
        text += '{dynamic}';
        lastDynamic = true;
      } else {
        text += piece;
        if (piece !== '') lastDynamic = false;
      }
    }
    return { kind: 'partial', value: text.replace(/\/{2,}/g, '/') };
  };

  const arrayOf = (expr: Node | undefined): ArrayLiteralExpression | undefined => {
    if (expr === undefined) return undefined;
    const e = unwrap(expr);
    if (Node.isArrayLiteralExpression(e)) return e;
    const init = constInitOf(e);
    return init === undefined ? undefined : (() => { const u = unwrap(init); return Node.isArrayLiteralExpression(u) ? u : undefined; })();
  };

  const objectOf = (expr: Node | undefined): ObjectLiteralExpression | undefined => {
    if (expr === undefined) return undefined;
    const e = unwrap(expr);
    if (Node.isObjectLiteralExpression(e)) return e;
    const init = constInitOf(e);
    return init === undefined ? undefined : (() => { const u = unwrap(init); return Node.isObjectLiteralExpression(u) ? u : undefined; })();
  };

  const functionOf = (expr: Node | undefined): Node | undefined => {
    if (expr === undefined) return undefined;
    const e = unwrap(expr);
    if (Node.isArrowFunction(e) || Node.isFunctionExpression(e)) return e;
    if (!Node.isIdentifier(e)) return undefined;
    const d = declsOf(e)[0];
    if (d === undefined) return undefined;
    if (Node.isFunctionDeclaration(d)) return d;
    if (Node.isVariableDeclaration(d) && !isAssigned(d)) {
      const init = d.getInitializer();
      const u = init === undefined ? undefined : unwrap(init);
      if (u !== undefined && (Node.isArrowFunction(u) || Node.isFunctionExpression(u))) return u;
    }
    return undefined;
  };

  const pathsOf = (expr: Node | undefined): PathRes[] => {
    const arr = expr === undefined ? undefined : (() => { const u = unwrap(expr); return Node.isArrayLiteralExpression(u) ? u : undefined; })();
    if (arr === undefined) return [pathOf(expr)];
    if (arr.getElements().length === 0) return [{ kind: 'dynamic' }];
    return arr.getElements().map((el) => (Node.isSpreadElement(el) ? ({ kind: 'dynamic' } as PathRes) : pathOf(el)));
  };

  const prop = (obj: ObjectLiteralExpression, name: string): { value: Node | undefined; node: Node } | undefined => {
    let found: { value: Node | undefined; node: Node } | undefined;
    for (const p of obj.getProperties()) {
      if (Node.isPropertyAssignment(p)) {
        const n = p.getNameNode();
        const key = Node.isIdentifier(n) || Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n) ? (Node.isIdentifier(n) ? n.getText() : n.getLiteralValue()) : undefined;
        if (key === name) found = { value: p.getInitializer(), node: p };
      } else if (Node.isShorthandPropertyAssignment(p)) {
        if (p.getName() === name) found = { value: p.getNameNode(), node: p };
      } else if (Node.isMethodDeclaration(p)) {
        if (p.getName() === name) found = { value: undefined, node: p };
      }
    }
    return found;
  };

  const hasSpread = (obj: ObjectLiteralExpression): boolean => obj.getProperties().some((p) => Node.isSpreadAssignment(p));

  const imports = (): ImportRec[] => {
    if (importList !== undefined) return importList;
    const out: ImportRec[] = [];
    const add = (module: string, line: number): void => { if (!isRelativeSpec(module)) out.push({ module: module.replace(/^node:/, ''), pkg: pkgOf(module), line }); };
    for (const d of sf.getImportDeclarations()) if (!d.isTypeOnly()) add(d.getModuleSpecifierValue(), d.getStartLineNumber());
    for (const d of all(SyntaxKind.ImportEqualsDeclaration)) {
      if (Node.isImportEqualsDeclaration(d) && !d.isTypeOnly()) {
        const ref = d.getModuleReference();
        if (Node.isExternalModuleReference(ref)) { const s = staticString(ref.getExpression()); if (s !== null) add(s, d.getStartLineNumber()); }
      }
    }
    for (const c of all<CallExpression>(SyntaxKind.CallExpression)) {
      const callee = c.getExpression();
      const s = staticString(c.getArguments()[0]);
      if (s === null) continue;
      if (callee.getKind() === SyntaxKind.ImportKeyword) add(s, c.getStartLineNumber());
      else if (Node.isIdentifier(callee) && callee.getText() === 'require' && resolveExpression(c).kind === 'module') add(s, c.getStartLineNumber());
    }
    out.sort((a, b) => a.line - b.line);
    importList = out;
    return out;
  };

  const nameLine = (callee: Node): number => {
    const e = unwrap(callee);
    if (Node.isPropertyAccessExpression(e)) return e.getNameNode().getStartLineNumber();
    if (Node.isElementAccessExpression(e)) { const a = e.getArgumentExpression(); return a === undefined ? e.getStartLineNumber() : a.getStartLineNumber(); }
    return e.getStartLineNumber();
  };

  return {
    file, sf, claimed: new Set<Node>(), all, calls: () => all<CallExpression>(SyntaxKind.CallExpression), symbolOf: (e) => symbolOf(e), isGlobal, strOf, numOf: (e) => numOf(e),
    constInitOf, objectOf, arrayOf, functionOf, pathOf, pathsOf, prop, hasSpread, imports,
    importsPackage: (...pkgs) => imports().some((i) => pkgs.includes(i.pkg)), nameLine, isAssigned,
  };
}
