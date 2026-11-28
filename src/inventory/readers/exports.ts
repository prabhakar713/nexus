import { lstatSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind, type BinaryExpression, type ObjectLiteralExpression, type ParameterDeclaration } from 'ts-morph';
import { newAnalysisProject } from '../../core/project.js';
import { readSourceFile, type Confidence } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import { createFileCtx, unwrapExpression, type FileCtx } from '../context.js';
import type { ExportKind, Reason, RawItem } from '../types.js';

/**
 * Public exports of a library (T41, SPEC phase 3 section 1.4 `public-export`). Roots: the existing files named by main, module, bin and exports (package-json reader).
 * Recognised shapes: CommonJS `module.exports = { a, b: fn, c() {} }`, `module.exports = fn | class`, `module.exports.x = ...`, `exports.x = ...`, `Object.defineProperty(exports, 'x', ...)`;
 * ES `export function|class|const|enum|namespace`, `export { a, b as c }`, `export { x } from './m'`, `export * as ns from './m'`, `export default ...`, `export = ...`.
 * `export *` and `module.exports = require('...')` give one REVIEW `star-reexport` item (no names). A computed name or a spread gives UNPROVEN `computed-property` / `spread-arguments`.
 * `definedAt` follows ONE relative import hop (`require('./math')`, `import ... from './math'`) to the file and line of the declaration name. Only a count is kept of the parameters
 * (JavaScript `length` rule: those before the first default or rest parameter); no parameter name, type, body or comment is read into the output.
 */
interface Facts { exportKind: ExportKind; arity: number | null; async: boolean | null; definedAt: string | null }
interface Entry { name: string; line: number; esm: boolean; facts: Facts; confidence?: Confidence; reason?: Reason }
interface Loaded { rel: string; ctx: FileCtx }

const EXTENSIONS = ['.js', '.cjs', '.mjs', '.ts', '.cts', '.mts', '.jsx', '.tsx'];
const SECRET_FILE = /^(\.env(\..*)?|\.npmrc|.*\.(pem|key|p12|pfx|jks))$/i;
const VALUE: Facts = { exportKind: 'value', arity: null, async: null, definedAt: null };
const NAMESPACE: Facts = { exportKind: 'namespace', arity: null, async: null, definedAt: null };

function isFile(abs: string): boolean {
  try { const st = lstatSync(abs); return st.isFile() && !st.isSymbolicLink(); } catch { return false; }
}

export function arityOf(fn: Node): number {
  const params = (fn as unknown as { getParameters(): ParameterDeclaration[] }).getParameters();
  let n = 0;
  for (const p of params) {
    if (p.getName() === 'this') continue;
    if (p.isRestParameter() || p.hasInitializer()) break;
    n++;
  }
  return n;
}

function isFunctionLike(n: Node): boolean {
  return Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isFunctionDeclaration(n) || Node.isMethodDeclaration(n);
}


const bindingNames = (nameNode: Node): string[] =>
  Node.isIdentifier(nameNode) ? [nameNode.getText()] : nameNode.getDescendantsOfKind(SyntaxKind.BindingElement).flatMap((b) => bindingNames(b.getNameNode()));

/** True when `name` is declared (parameter, variable, function, class, import, catch variable) in a scope that encloses `from`. Purely syntactic. */
export function declaredInScope(from: Node, name: string): boolean {
  for (let cur: Node | undefined = from.getParent(); cur !== undefined; cur = cur.getParent()) {
    if (Node.isFunctionDeclaration(cur) || Node.isFunctionExpression(cur) || Node.isArrowFunction(cur) || Node.isMethodDeclaration(cur) || Node.isConstructorDeclaration(cur)) {
      if (cur.getParameters().some((p) => bindingNames(p.getNameNode()).includes(name))) return true;
      if (Node.isFunctionExpression(cur) && cur.getName() === name) return true;
    }
    if (Node.isCatchClause(cur)) { const v = cur.getVariableDeclaration(); if (v !== undefined && bindingNames(v.getNameNode()).includes(name)) return true; }
    if (Node.isSourceFile(cur) || Node.isBlock(cur) || Node.isModuleBlock(cur) || Node.isCaseClause(cur) || Node.isDefaultClause(cur)) {
      for (const st of cur.getStatements()) {
        if (Node.isVariableStatement(st) && st.getDeclarations().some((d) => bindingNames(d.getNameNode()).includes(name))) return true;
        if ((Node.isFunctionDeclaration(st) || Node.isClassDeclaration(st)) && st.getName() === name) return true;
        if (Node.isImportDeclaration(st)) {
          const clause = st.getImportClause();
          if (clause !== undefined && (clause.getDefaultImport()?.getText() === name || clause.getNamespaceImport()?.getText() === name || clause.getNamedImports().some((i) => (i.getAliasNode() ?? i.getNameNode()).getText() === name))) return true;
        }
      }
    }
  }
  return false;
}

export class ExportReader {
  private readonly project = newAnalysisProject();
  private readonly loaded = new Map<string, Loaded | null>();
  private readonly entries = new Map<string, Entry[]>();

  constructor(private readonly root: string) {}

  /** Project-relative path of the file a relative specifier points at, or undefined. */
  private resolve(fromRel: string, spec: string): string | undefined {
    if (!spec.startsWith('.')) return undefined;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), spec));
    if (base === '..' || base.startsWith('../')) return undefined;
    const withoutJs = base.replace(/\.(c|m)?js$/, '');
    const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)];
    if (withoutJs !== base) candidates.push(...['.ts', '.tsx', '.cts', '.mts'].map((e) => withoutJs + e));
    return candidates.find((c) => EXTENSIONS.some((e) => c.endsWith(e)) && !SECRET_FILE.test(path.posix.basename(c)) && isFile(path.join(this.root, c)));
  }

  private load(rel: string): Loaded | null {
    if (this.loaded.has(rel)) return this.loaded.get(rel)!;
    let result: Loaded | null = null;
    if (EXTENSIONS.some((e) => rel.endsWith(e)) && !rel.endsWith('.d.ts') && !SECRET_FILE.test(path.posix.basename(rel))) {
      const read = readSourceFile(path.join(this.root, rel));
      if (read.status === 'ok') {
        const sf = this.project.createSourceFile('/' + rel, read.text, { overwrite: true });
        const diagnostics = (sf.compilerNode as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
        if (diagnostics.length === 0) result = { rel, ctx: createFileCtx(rel, sf) };
      }
    }
    this.loaded.set(rel, result);
    return result;
  }

  /** Public export items of one entry file. */
  itemsOf(rel: string): RawItem<'public-export'>[] {
    return this.exportsOf(rel, 0).map((e) =>
      makeItem('public-export', e.esm ? 'esm-export' : 'cjs-export', rel, e.line, { name: e.name, exportKind: e.facts.exportKind, arity: e.facts.arity, async: e.facts.async, definedAt: e.facts.definedAt },
        e.confidence === undefined ? {} : { confidence: e.confidence, reason: e.reason ?? null }));
  }

  private exportsOf(rel: string, hop: number): Entry[] {
    const key = `${rel}#${hop}`;
    const cached = this.entries.get(key);
    if (cached !== undefined) return cached;
    this.entries.set(key, []); // cycle guard
    const ld = this.load(rel);
    const list = ld === null ? [] : this.collect(ld, hop);
    list.sort((a, b) => a.line - b.line);
    this.entries.set(key, list);
    return list;
  }

  private hopFacts(ld: Loaded, spec: string, imported: string, hop: number): Facts {
    if (hop >= 1) return VALUE;
    const target = this.resolve(ld.rel, spec);
    if (target === undefined) return VALUE;
    if (imported === '*') return NAMESPACE;
    const found = this.exportsOf(target, hop + 1).find((e) => e.name === imported);
    return found === undefined ? VALUE : found.facts;
  }

  private fnFacts(ld: Loaded, fn: Node, line: number): Facts {
    const isAsync = (fn as unknown as { isAsync?: () => boolean }).isAsync?.() ?? false;
    return { exportKind: 'function', arity: arityOf(fn), async: isAsync, definedAt: `${ld.rel}:${line}` };
  }

  private nameLineOf(n: Node): number {
    const named = n as unknown as { getNameNode?: () => Node | undefined };
    return (named.getNameNode?.() ?? n).getStartLineNumber();
  }

  /** What a declaration (not an expression) is. */
  private declFacts(ld: Loaded, d: Node, fallbackLine: number, hop: number, depth: number): Facts {
    if (Node.isFunctionDeclaration(d)) return this.fnFacts(ld, d, this.nameLineOf(d));
    if (Node.isClassDeclaration(d)) return { exportKind: 'class', arity: null, async: null, definedAt: `${ld.rel}:${this.nameLineOf(d)}` };
    if (Node.isEnumDeclaration(d)) return { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${this.nameLineOf(d)}` };
    if (Node.isModuleDeclaration(d)) return { exportKind: 'namespace', arity: null, async: null, definedAt: `${ld.rel}:${this.nameLineOf(d)}` };
    if (Node.isVariableDeclaration(d)) {
      const init = d.getInitializer();
      const line = d.getNameNode().getStartLineNumber();
      if (init === undefined) return { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${line}` };
      const e = unwrapExpression(init);
      if (isFunctionLike(e)) return this.fnFacts(ld, e, line);
      if (Node.isClassExpression(e)) return { exportKind: 'class', arity: null, async: null, definedAt: `${ld.rel}:${line}` };
      if (this.requireSpec(ld, e) !== undefined) return NAMESPACE;
      if (Node.isIdentifier(e) && depth < 3) return this.classify(ld, e, line, hop, depth + 1);
      return { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${line}` };
    }
    if (Node.isBindingElement(d)) {
      const decl = d.getFirstAncestor((a) => Node.isVariableDeclaration(a));
      const init = decl !== undefined && Node.isVariableDeclaration(decl) ? decl.getInitializer() : undefined;
      const spec = init === undefined ? undefined : this.requireSpec(ld, unwrapExpression(init));
      const pattern = d.getParent();
      if (spec !== undefined && Node.isObjectBindingPattern(pattern)) {
        const imported = d.getPropertyNameNode()?.getText() ?? d.getName();
        return this.hopFacts(ld, spec, imported, hop);
      }
      return VALUE;
    }
    if (Node.isImportSpecifier(d)) {
      const decl = d.getImportDeclaration();
      return this.hopFacts(ld, decl.getModuleSpecifierValue(), d.getNameNode().getText(), hop);
    }
    if (Node.isImportClause(d)) return this.hopFacts(ld, (d.getParent() as import('ts-morph').ImportDeclaration).getModuleSpecifierValue(), 'default', hop);
    if (Node.isNamespaceImport(d)) return this.hopFacts(ld, d.getFirstAncestorByKind(SyntaxKind.ImportDeclaration)!.getModuleSpecifierValue(), '*', hop);
    return { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${fallbackLine}` };
  }

  /** The specifier of `require('<relative>')`, or undefined. */
  private requireSpec(ld: Loaded, e: Node): string | undefined {
    if (!Node.isCallExpression(e)) return undefined;
    const callee = e.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require' || !ld.ctx.isGlobal(callee, 'require')) return undefined;
    const spec = ld.ctx.strOf(e.getArguments()[0]);
    return spec !== null && spec.startsWith('.') ? spec : undefined;
  }

  /** What an exported value expression is. */
  private classify(ld: Loaded, expr: Node, fallbackLine: number, hop: number, depth = 0): Facts {
    const e = unwrapExpression(expr);
    if (isFunctionLike(e)) return this.fnFacts(ld, e, e.getStartLineNumber());
    if (Node.isClassExpression(e)) return { exportKind: 'class', arity: null, async: null, definedAt: `${ld.rel}:${e.getStartLineNumber()}` };
    if (this.requireSpec(ld, e) !== undefined) return NAMESPACE;
    if (Node.isIdentifier(e)) {
      const parent = e.getParent();
      const sym = parent !== undefined && Node.isShorthandPropertyAssignment(parent) && parent.getNameNode() === e ? parent.getValueSymbol() : e.getSymbol();
      const decl = (sym?.getDeclarations() ?? []).find((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d) && !Node.isShorthandPropertyAssignment(d) && !Node.isExportSpecifier(d));
      if (decl !== undefined && depth < 4) return this.declFacts(ld, decl, fallbackLine, hop, depth);
    }
    return { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${fallbackLine}` };
  }

  private fromObject(ld: Loaded, obj: ObjectLiteralExpression, hop: number, out: Entry[]): void {
    for (const prop of obj.getProperties()) {
      const line = prop.getStartLineNumber();
      if (Node.isSpreadAssignment(prop)) { out.push({ name: '*', line, esm: false, facts: VALUE, confidence: 'UNPROVEN', reason: 'spread-arguments' }); continue; }
      const nameNode = (prop as unknown as { getNameNode(): Node }).getNameNode();
      let name: string | null;
      if (Node.isComputedPropertyName(nameNode)) name = ld.ctx.strOf(nameNode.getExpression());
      else if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode)) name = nameNode.getLiteralText();
      else name = nameNode.getText();
      if (name === null) { out.push({ name: '*', line, esm: false, facts: VALUE, confidence: 'UNPROVEN', reason: 'computed-property' }); continue; }
      if (Node.isShorthandPropertyAssignment(prop)) out.push({ name, line, esm: false, facts: this.classify(ld, prop.getNameNode(), line, hop) });
      else if (Node.isPropertyAssignment(prop)) { const init = prop.getInitializer(); out.push({ name, line, esm: false, facts: init === undefined ? VALUE : this.classify(ld, init, line, hop) }); }
      else if (Node.isMethodDeclaration(prop)) out.push({ name, line, esm: false, facts: this.fnFacts(ld, prop, line) });
      else if (Node.isGetAccessorDeclaration(prop) || Node.isSetAccessorDeclaration(prop)) { if (!out.some((o) => o.name === name && o.line === line)) out.push({ name, line, esm: false, facts: { exportKind: 'value', arity: null, async: null, definedAt: `${ld.rel}:${line}` } }); }
    }
  }

  private collect(ld: Loaded, hop: number): Entry[] {
    const out: Entry[] = [];
    const { ctx } = ld;
    // TypeScript treats `module.exports = ...` and `exports.x = ...` as declarations in JavaScript files and resolves the identifier to them even when a parameter or variable
    // of the same name is in scope, so the symbol table cannot tell the CommonJS object from a shadowing name: look for a real declaration in the enclosing scopes instead.
    const implicit = (n: Node): boolean => !declaredInScope(n, n.getText());
    const isModuleIdent = (n: Node): boolean => Node.isIdentifier(n) && n.getText() === 'module' && implicit(n);
    const isExportsObject = (n: Node): boolean => {
      const e = unwrapExpression(n);
      if (Node.isIdentifier(e)) {
        if (e.getText() !== 'exports') return false;
        return implicit(e);
      }
      return Node.isPropertyAccessExpression(e) && e.getName() === 'exports' && isModuleIdent(unwrapExpression(e.getExpression()));
    };

    // ---- CommonJS
    for (const b of ctx.all<BinaryExpression>(SyntaxKind.BinaryExpression)) {
      if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
      const left = unwrapExpression(b.getLeft());
      const line = b.getStartLineNumber();
      const right = b.getRight();
      if (Node.isPropertyAccessExpression(left) && left.getName() === 'exports' && isModuleIdent(unwrapExpression(left.getExpression()))) {
        const r = unwrapExpression(right);
        let obj: ObjectLiteralExpression | undefined = Node.isObjectLiteralExpression(r) ? r : undefined;
        if (obj === undefined && Node.isIdentifier(r)) { const init = ctx.constInitOf(r); if (init !== undefined && Node.isObjectLiteralExpression(unwrapExpression(init))) obj = unwrapExpression(init) as ObjectLiteralExpression; }
        if (obj !== undefined) this.fromObject(ld, obj, hop, out);
        else if (Node.isCallExpression(r) && Node.isIdentifier(r.getExpression()) && r.getExpression().getText() === 'require') out.push({ name: '*', line, esm: false, facts: NAMESPACE, confidence: 'REVIEW', reason: 'star-reexport' });
        else out.push({ name: 'default', line, esm: false, facts: this.classify(ld, r, line, hop) });
        continue;
      }
      let name: string | null | undefined;
      let at = line;
      if (Node.isPropertyAccessExpression(left) && isExportsObject(left.getExpression())) { name = left.getName(); at = left.getNameNode().getStartLineNumber(); }
      else if (Node.isElementAccessExpression(left) && isExportsObject(left.getExpression())) { const arg = left.getArgumentExpression(); name = ctx.strOf(arg); at = left.getStartLineNumber(); }
      if (name === undefined) continue;
      if (name === null) { out.push({ name: '*', line: at, esm: false, facts: VALUE, confidence: 'UNPROVEN', reason: 'computed-property' }); continue; }
      if (name === '__esModule') continue;
      out.push({ name, line: at, esm: false, facts: this.classify(ld, right, at, hop) });
    }
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'defineProperty') continue;
      const target = callee.getExpression();
      if (!Node.isIdentifier(target) || target.getText() !== 'Object') continue;
      const args = call.getArguments();
      if (args[0] === undefined || !isExportsObject(args[0])) continue;
      const name = ctx.strOf(args[1]);
      if (name === null) out.push({ name: '*', line: call.getStartLineNumber(), esm: false, facts: VALUE, confidence: 'UNPROVEN', reason: 'computed-property' });
      else if (name !== '__esModule') out.push({ name, line: call.getStartLineNumber(), esm: false, facts: { ...VALUE, definedAt: `${ld.rel}:${call.getStartLineNumber()}` } });
    }

    // ---- ES modules (top-level statements)
    for (const st of ld.ctx.sf.getStatements()) {
      if (Node.isFunctionDeclaration(st) || Node.isClassDeclaration(st)) {
        if (!st.hasExportKeyword()) continue;
        const isDefault = st.hasDefaultKeyword();
        const name = isDefault ? 'default' : st.getName();
        if (name === undefined) continue;
        out.push({ name, line: isDefault && st.getNameNode() === undefined ? st.getStartLineNumber() : this.nameLineOf(st), esm: true, facts: this.declFacts(ld, st, st.getStartLineNumber(), hop, 0) });
      } else if (Node.isVariableStatement(st)) {
        if (!st.hasExportKeyword()) continue;
        for (const d of st.getDeclarations()) {
          const nameNode = d.getNameNode();
          if (Node.isIdentifier(nameNode)) out.push({ name: nameNode.getText(), line: nameNode.getStartLineNumber(), esm: true, facts: this.declFacts(ld, d, nameNode.getStartLineNumber(), hop, 0) });
          else for (const el of nameNode.getDescendantsOfKind(SyntaxKind.BindingElement)) { const n = el.getNameNode(); if (Node.isIdentifier(n)) out.push({ name: n.getText(), line: n.getStartLineNumber(), esm: true, facts: { ...VALUE, definedAt: `${ld.rel}:${n.getStartLineNumber()}` } }); }
        }
      } else if (Node.isEnumDeclaration(st) || Node.isModuleDeclaration(st)) {
        if (st.hasExportKeyword()) out.push({ name: st.getName(), line: this.nameLineOf(st), esm: true, facts: this.declFacts(ld, st, st.getStartLineNumber(), hop, 0) });
      } else if (Node.isExportDeclaration(st)) {
        if (st.isTypeOnly()) continue;
        const spec = st.getModuleSpecifierValue();
        const line = st.getStartLineNumber();
        const ns = st.getNamespaceExport();
        if (ns !== undefined) { out.push({ name: ns.getName(), line, esm: true, facts: NAMESPACE }); continue; }
        const named = st.getNamedExports();
        if (spec !== undefined && named.length === 0) { out.push({ name: '*', line, esm: true, facts: NAMESPACE, confidence: 'REVIEW', reason: 'star-reexport' }); continue; }
        for (const el of named) {
          if (el.isTypeOnly()) continue;
          const exported = el.getAliasNode()?.getText() ?? el.getNameNode().getText();
          const elLine = el.getStartLineNumber();
          const local = spec === undefined ? el.getLocalTargetDeclarations()[0] : undefined;
          const facts = spec !== undefined ? this.hopFacts(ld, spec, el.getNameNode().getText(), hop) : local !== undefined ? this.declFacts(ld, local, elLine, hop, 0) : { ...VALUE, definedAt: `${ld.rel}:${elLine}` };
          out.push({ name: exported, line: elLine, esm: true, facts });
        }
      } else if (Node.isExportAssignment(st)) {
        out.push({ name: 'default', line: st.getStartLineNumber(), esm: true, facts: this.classify(ld, st.getExpression(), st.getStartLineNumber(), hop) });
      }
    }
    return out;
  }
}
