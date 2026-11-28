import { Node, SyntaxKind, type Identifier, type SourceFile } from 'ts-morph';
import type { Confidence } from './confidence.js';

/**
 * Proof of binding (T16). Everything here is a pure function of one parsed file: no file system, no network.
 * "Resolved" means the ts-morph symbol table links an identifier to an import or require of a module. It does not
 * mean the program type-checks, and it cannot see across files (decision D10).
 */
export const norm = (m: string): string => m.replace(/^node:/, '');

export type UnprovenReason =
  | 'dynamic-require' | 'dynamic-import' | 'computed-property' | 'spread'
  | 'unresolved-binding' | 'reassignable-alias' | 'unknown-arguments' | 'unfollowed-alias';

export type BoundHow = 'import-specifier' | 'namespace-import' | 'import-equals' | 'require' | 'destructured' | 'alias' | 'dynamic-import';

export interface ModuleRef {
  module: string;
  /** null for the whole module (namespace, default import, require result); the member name for a named binding. */
  imported: string | null;
  confidence: Confidence;
  /** How the binding was created. Recipes rewrite only the shapes they claim (for example import-specifier). */
  how: BoundHow;
}

export type Resolution =
  | { kind: 'module'; ref: ModuleRef }
  /** No declaration in this file: a global such as process, Buffer or an undeclared name. */
  | { kind: 'global'; name: string }
  /** Declared locally and not a Node.js module (object literal, parameter, relative import, function, ...). */
  | { kind: 'local' }
  | { kind: 'unproven'; reason: UnprovenReason };

const MAX_DEPTH = 4;
/** Modules whose `.promises` member is the `<module>/promises` module (fs.promises, dns.promises, ...). */
const PROMISES_SUBPATH = new Set(['fs', 'dns', 'stream', 'timers', 'readline']);

/**
 * Declarations of an identifier in the analysed file. The in-memory project carries the TypeScript default libraries,
 * which declare names such as `crypto` (DOM). Those are not declarations the program wrote, so they are ignored.
 */
export function declarationsOf(id: Node): Node[] {
  // In a .js file TypeScript also records `x.y = v` as a declaration of `x` (an expando assignment), as a bare Identifier node.
  // A written declaration is never a bare Identifier, so those are ignored: `process.config = {}` must still see the global `process`.
  return (id.getSymbol()?.getDeclarations() ?? []).filter((d) => !d.getSourceFile().isDeclarationFile() && !Node.isIdentifier(d));
}

export function staticString(n: Node | undefined): string | null {
  if (!n) return null;
  if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) return n.getLiteralValue();
  return null;
}

function unwrap(n: Node): Node {
  let cur = n;
  for (;;) {
    if (Node.isParenthesizedExpression(cur) || Node.isNonNullExpression(cur) || Node.isAsExpression(cur) || Node.isSatisfiesExpression(cur) || Node.isTypeAssertion(cur)) cur = cur.getExpression();
    else return cur;
  }
}

const isRelative = (spec: string): boolean => spec.startsWith('.') || spec.startsWith('/');

/** Confidence of the identifier `require` itself. null when `id` is not named require. */
function requireIdentifierConfidence(id: Node, depth: number): Confidence | null {
  if (!Node.isIdentifier(id) || id.getText() !== 'require') return null;
  const decls = declarationsOf(id);
  if (decls.length === 0) return 'SAFE'; // the CommonJS global
  const d = decls[0];
  if (Node.isVariableDeclaration(d)) {
    const init = d.getInitializer();
    if (init && Node.isCallExpression(init) && depth < MAX_DEPTH) {
      const callee = resolveExpression(init.getExpression(), depth + 1);
      if (callee.kind === 'module' && callee.ref.module === 'module' && callee.ref.imported === 'createRequire') return 'SAFE';
      // module.createRequire(...)
      const ex = unwrap(init.getExpression());
      if (Node.isPropertyAccessExpression(ex) && ex.getName() === 'createRequire') {
        const base = resolveExpression(ex.getExpression(), depth + 1);
        if (base.kind === 'module' && base.ref.module === 'module' && base.ref.imported === null) return 'SAFE';
      }
    }
  }
  return 'REVIEW'; // a local function named require: resolved, but not provably Node's
}

/** require('x') or import('x') with a static specifier. */
function loadCall(n: Node, depth: number): { module: string; confidence: Confidence; how: BoundHow } | null {
  if (!Node.isCallExpression(n)) return null;
  const callee = n.getExpression();
  const arg = n.getArguments()[0];
  if (callee.getKind() === SyntaxKind.ImportKeyword) {
    const s = staticString(arg);
    return s === null || isRelative(s) ? null : { module: norm(s), confidence: 'SAFE', how: 'dynamic-import' };
  }
  const conf = requireIdentifierConfidence(callee, depth);
  if (conf === null) return null;
  const s = staticString(arg);
  return s === null || isRelative(s) ? null : { module: norm(s), confidence: conf, how: 'require' };
}

export function resolveExpression(expr: Node, depth = 0): Resolution {
  if (depth > MAX_DEPTH) return { kind: 'unproven', reason: 'unresolved-binding' };
  const e = unwrap(expr);
  if (Node.isAwaitExpression(e)) return resolveExpression(e.getExpression(), depth + 1);
  if (Node.isIdentifier(e)) return resolveIdentifier(e, depth);
  if (Node.isCallExpression(e)) {
    const load = loadCall(e, depth);
    if (load) return { kind: 'module', ref: { module: load.module, imported: null, confidence: load.confidence, how: load.how } };
    return { kind: 'local' };
  }
  if (Node.isPropertyAccessExpression(e) || Node.isElementAccessExpression(e)) {
    const member = Node.isPropertyAccessExpression(e) ? e.getName() : staticString(e.getArgumentExpression());
    if (member === null) return { kind: 'local' };
    const base = resolveExpression(e.getExpression(), depth + 1);
    if (base.kind === 'module' && base.ref.imported === null) {
      if (base.ref.how === 'dynamic-import' && member === 'default') {
        return { kind: 'module', ref: { module: base.ref.module, imported: null, confidence: base.ref.confidence, how: 'dynamic-import' } };
      }
      if (PROMISES_SUBPATH.has(base.ref.module) && member === 'promises') return { kind: 'module', ref: { module: `${base.ref.module}/promises`, imported: null, confidence: base.ref.confidence, how: base.ref.how } };
      return { kind: 'module', ref: { module: base.ref.module, imported: member, confidence: base.ref.confidence, how: base.ref.how } };
    }
    if (base.kind === 'global' && (base.name === 'globalThis' || base.name === 'global')) {
      return { kind: 'global', name: member };
    }
    return { kind: 'local' };
  }
  return { kind: 'local' };
}

function declarationKind(d: Node): 'const' | 'let' | 'var' | null {
  const stmt = d.getFirstAncestorByKind(SyntaxKind.VariableStatement);
  const k = stmt?.getDeclarationKind();
  return k === 'const' || k === 'let' || k === 'var' ? k : null;
}

function findEnclosingValueDeclaration(id: Identifier, name: string): Node | undefined {
  let cur: Node | undefined = id.getParent();
  while (cur) {
    if (Node.isFunctionLikeDeclaration(cur)) {
      for (const p of cur.getParameters()) {
        if (p.getName() === name) return p;
      }
    }
    if (Node.isBlock(cur) || Node.isSourceFile(cur) || Node.isModuleBlock(cur)) {
      for (const st of cur.getStatements()) {
        if (Node.isVariableStatement(st)) {
          for (const d of st.getDeclarationList().getDeclarations()) {
            if (Node.isIdentifier(d.getNameNode()) && d.getNameNode().getText() === name) return d;
          }
        } else if ((Node.isFunctionDeclaration(st) || Node.isClassDeclaration(st)) && st.getName() === name) {
          return st;
        } else if (Node.isImportDeclaration(st)) {
          const cl = st.getImportClause();
          if (cl?.getDefaultImport()?.getText() === name) return cl;
          const ns = cl?.getNamespaceImport();
          if (ns?.getText() === name) return ns.getParent() ?? ns;
          for (const sp of cl?.getNamedImports() ?? []) {
            if ((sp.getAliasNode() ?? sp.getNameNode()).getText() === name) return sp;
          }
        }
      }
    }
    cur = cur.getParent();
  }
  return undefined;
}

export function resolveIdentifier(id: Identifier, depth = 0): Resolution {
  let decls = declarationsOf(id);
  if (decls.length === 0 && (id.getText() === 'globalThis' || id.getText() === 'global')) {
    const localDecl = findEnclosingValueDeclaration(id, id.getText());
    if (localDecl) decls = [localDecl];
  }
  if (decls.length === 0) return { kind: 'global', name: id.getText() };
  for (const d of decls) {
    if (Node.isImportSpecifier(d)) {
      const spec = d.getImportDeclaration().getModuleSpecifierValue();
      if (isRelative(spec)) return { kind: 'local' };
      return { kind: 'module', ref: { module: norm(spec), imported: d.getNameNode().getText(), confidence: 'SAFE', how: 'import-specifier' } };
    }
    if (Node.isNamespaceImport(d) || Node.isImportClause(d)) {
      const imp = d.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
      if (!imp) continue;
      const spec = imp.getModuleSpecifierValue();
      if (isRelative(spec)) return { kind: 'local' };
      return { kind: 'module', ref: { module: norm(spec), imported: null, confidence: 'SAFE', how: 'namespace-import' } };
    }
    if (Node.isImportEqualsDeclaration(d)) {
      const ref = d.getModuleReference();
      if (Node.isExternalModuleReference(ref)) {
        const s = staticString(ref.getExpression());
        if (s !== null && !isRelative(s)) return { kind: 'module', ref: { module: norm(s), imported: null, confidence: 'SAFE', how: 'import-equals' } };
      }
      return { kind: 'local' };
    }
    if (Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode())) {
      const init = d.getInitializer();
      if (!init) return { kind: 'local' };
      const r = resolveExpression(init, depth + 1);
      const viaIdentifier = Node.isIdentifier(unwrap(init));
      if (r.kind === 'module') {
        if (viaIdentifier && declarationKind(d) !== 'const') return { kind: 'unproven', reason: 'reassignable-alias' };
        return viaIdentifier ? { kind: 'module', ref: { ...r.ref, how: 'alias' } } : r;
      }
      if (r.kind === 'global' && viaIdentifier && declarationKind(d) === 'const') return r;
      return r.kind === 'unproven' ? r : { kind: 'local' };
    }
    if (Node.isBindingElement(d)) {
      const pattern = d.getParent();
      const decl = pattern ? pattern.getParent() : undefined;
      if (!pattern || !Node.isObjectBindingPattern(pattern) || !decl || !Node.isVariableDeclaration(decl)) return { kind: 'local' };
      const init = decl.getInitializer();
      if (!init) return { kind: 'local' };
      const base = resolveExpression(init, depth + 1);
      if (base.kind !== 'module' || base.ref.imported !== null) return { kind: 'local' };
      if (d.getDotDotDotToken()) return { kind: 'unproven', reason: 'spread' };
      const nameNode = d.getPropertyNameNode();
      if (nameNode && Node.isComputedPropertyName(nameNode)) return { kind: 'unproven', reason: 'computed-property' };
      if (declarationKind(decl) !== 'const' && base.ref.how === 'dynamic-import') return { kind: 'unproven', reason: 'reassignable-alias' };
      const importedName = nameNode?.getText() ?? d.getNameNode().getText();
      if (base.ref.how === 'dynamic-import' && importedName === 'default') {
        return { kind: 'module', ref: { module: base.ref.module, imported: null, confidence: base.ref.confidence, how: 'dynamic-import' } };
      }
      return { kind: 'module', ref: { module: base.ref.module, imported: importedName, confidence: base.ref.confidence, how: 'destructured' } };
    }
  }
  return { kind: 'local' };
}

function relativeLooking(arg: Node): boolean {
  const a = unwrap(arg);
  if (Node.isTemplateExpression(a)) { const head = a.getHead().getLiteralText(); return head.length > 0 && isRelative(head); }
  if (Node.isBinaryExpression(a) && a.getOperatorToken().getKind() === SyntaxKind.PlusToken) return relativeLooking(a.getLeft());
  const s = staticString(a);
  return s !== null && isRelative(s);
}

export interface UnprovenSiteNode { node: Node; reason: UnprovenReason }

export interface UnprovenOptions {
  /** Report require(x) and import(x) where x is not a static string. Detect does; recipes do not. */
  dynamicLoads: boolean;
  /**
   * Could (module, member) be something this analysis cares about? member '*' asks "does this module have any rule".
   * Used so that unrelated undeclared names and unrelated computed access are not reported.
   */
  candidate(module: string, member: string): boolean;
}

function objectPropertyTarget(objExpr: Node, member: string): Resolution | null {
  let obj: Node | undefined = unwrap(objExpr);
  if (Node.isIdentifier(obj)) {
    const d = declarationsOf(obj)[0];
    if (!d || !Node.isVariableDeclaration(d)) return null;
    const init = d.getInitializer();
    obj = init ? unwrap(init) : undefined;
  }
  if (!obj || !Node.isObjectLiteralExpression(obj)) return null;
  const prop = obj.getProperty(member) ?? obj.getProperties().find((p) => Node.isPropertyAssignment(p) && staticString(p.getNameNode()) === member);
  if (!prop) return null;
  if (Node.isShorthandPropertyAssignment(prop)) return resolveIdentifier(prop.getNameNode());
  if (Node.isPropertyAssignment(prop)) {
    const init = prop.getInitializer();
    return init ? resolveExpression(init) : null;
  }
  return null;
}

/** Sites where the analysis cannot decide. These stop a scan from ever saying CLEAN (T16). */
export function findUnproven(sf: SourceFile, opts: UnprovenOptions): UnprovenSiteNode[] {
  const out: UnprovenSiteNode[] = [];
  const add = (node: Node, reason: UnprovenReason) => out.push({ node, reason });
  sf.forEachDescendant((n) => {
    if (Node.isCallExpression(n)) {
      if (!opts.dynamicLoads) return;
      const callee = n.getExpression();
      const arg = n.getArguments()[0];
      if (!arg || staticString(arg) !== null || relativeLooking(arg)) return;
      if (callee.getKind() === SyntaxKind.ImportKeyword) add(n, 'dynamic-import');
      else if (requireIdentifierConfidence(callee, 0) !== null) add(n, 'dynamic-require');
      return;
    }
    if (Node.isElementAccessExpression(n)) {
      const staticMember = staticString(n.getArgumentExpression());
      if (staticMember !== null) {
        const propTarget = objectPropertyTarget(n.getExpression(), staticMember);
        if (propTarget && ((propTarget.kind === 'module' && opts.candidate(propTarget.ref.module, '*')) || (propTarget.kind === 'global' && propTarget.name === 'process' && opts.candidate('process', '*')))) {
          add(n, 'unfollowed-alias');
        }
        return;
      }
      const base = resolveExpression(n.getExpression());
      if (base.kind === 'module' && base.ref.imported === null && opts.candidate(base.ref.module, '*')) add(n, 'computed-property');
      else if (base.kind === 'global' && base.name === 'process' && opts.candidate('process', '*')) add(n, 'computed-property');
      return;
    }
    if (Node.isSpreadAssignment(n)) {
      const base = resolveExpression(n.getExpression());
      if (base.kind === 'module' && base.ref.imported === null && opts.candidate(base.ref.module, '*')) add(n, 'spread');
      else if (base.kind === 'global' && base.name === 'process' && opts.candidate('process', '*')) add(n, 'spread');
      return;
    }
    if (Node.isBindingElement(n)) {
      const r = n.getNameNode();
      if (!Node.isIdentifier(r) && !n.getDotDotDotToken()) return;
      const pattern = n.getParent();
      const decl = pattern ? pattern.getParent() : undefined;
      if (!pattern || !Node.isObjectBindingPattern(pattern) || !decl || !Node.isVariableDeclaration(decl)) return;
      const init = decl.getInitializer();
      if (!init) return;
      const base = resolveExpression(init);
      if (base.kind !== 'module' || base.ref.imported !== null || !opts.candidate(base.ref.module, '*')) return;
      if (n.getDotDotDotToken()) add(n, 'spread');
      else if (Node.isComputedPropertyName(n.getPropertyNameNode())) add(n, 'computed-property');
      return;
    }
    if (Node.isVariableDeclaration(n) && Node.isIdentifier(n.getNameNode())) {
      const init = n.getInitializer();
      if (init && Node.isIdentifier(unwrap(init)) && declarationKind(n) !== 'const') {
        const base = resolveExpression(init);
        if (base.kind === 'module' && base.ref.imported === null && opts.candidate(base.ref.module, '*')) add(n, 'reassignable-alias');
      }
      return;
    }
    if (Node.isPropertyAccessExpression(n)) {
      const member = n.getName();
      const propTarget = objectPropertyTarget(n.getExpression(), member);
      if (propTarget && ((propTarget.kind === 'module' && opts.candidate(propTarget.ref.module, '*')) || (propTarget.kind === 'global' && propTarget.name === 'process' && opts.candidate('process', '*')))) {
        add(n, 'unfollowed-alias');
        return;
      }
      const objRes = resolveExpression(n.getExpression());
      if (objRes.kind === 'global' && objRes.name !== 'process' && objRes.name !== 'globalThis' && objRes.name !== 'global' && opts.candidate(objRes.name, member)) {
        add(n, 'unresolved-binding');
      }
    }
  });
  return out;
}
