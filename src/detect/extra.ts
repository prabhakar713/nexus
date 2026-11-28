import { Node, SyntaxKind, type CallExpression, type NewExpression, type SourceFile } from 'ts-morph';
import type { Confidence } from '../core/confidence.js';
import { declarationsOf, resolveExpression, staticString } from '../core/binding.js';
import { badExitValue, calleeTarget, isFunctionLike, strip } from './checks.js';
import { ruleById } from './rules.js';
import type { DetectRule, Severity } from './rules.js';

/**
 * Detectors that need more than a single call or member access (T27): receivers followed through a variable, loop or callback,
 * assignments, module specifiers, comparisons and class heritage. All pure functions of one parsed file.
 */
export type Emit = (node: Node, rule: DetectRule, binding: Confidence, cap?: Confidence, severity?: Severity) => void;

const rule = (id: string): DetectRule => {
  const r = ruleById(id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
};

type Call = CallExpression | NewExpression;
function awaited(e: Node): Node {
  const s = strip(e);
  return Node.isAwaitExpression(s) ? strip(s.getExpression()) : s;
}
const decl = (id: Node): Node | undefined => declarationsOf(id)[0];
const ARRAY_CALLBACKS = new Set(['forEach', 'map', 'filter', 'some', 'every', 'find', 'findLast', 'flatMap', 'reduce']);
const LIST_PRESERVING = new Set(['filter', 'slice', 'sort', 'concat', 'reverse', 'flat', 'toSorted', 'toReversed']);

/** The `x` in `process.x` when `process` is the global; null otherwise. */
function processMember(e: Node): string | null {
  const s = strip(e);
  if (!Node.isPropertyAccessExpression(s)) return null;
  const base = resolveExpression(s.getExpression());
  return base.kind === 'global' && base.name === 'process' ? s.getName() : null;
}

// ---- NX-R017: Dirent.path ---------------------------------------------------------------------------------------

function withFileTypesTrue(call: Call): boolean {
  return call.getArguments().some((a) => {
    const o = strip(a);
    if (!Node.isObjectLiteralExpression(o)) return false;
    const p = o.getProperty('withFileTypes');
    return !!p && Node.isPropertyAssignment(p) && p.getInitializer()?.getKind() === SyntaxKind.TrueKeyword;
  });
}

/** readdir with withFileTypes: true, or opendir. The value is a list (or directory iterator) of Dirent. */
function isDirentProducer(call: Node): call is CallExpression {
  if (!Node.isCallExpression(call)) return false;
  const t = calleeTarget(call.getExpression());
  if (!t || (t.module !== 'fs' && t.module !== 'fs/promises')) return false;
  if (t.member === 'opendir' || t.member === 'opendirSync') return true;
  return (t.member === 'readdir' || t.member === 'readdirSync') && withFileTypesTrue(call);
}

function unwrapValue(n: Node): Node {
  let cur = n;
  for (;;) {
    const p = cur.getParent();
    if (p && (Node.isAwaitExpression(p) || Node.isParenthesizedExpression(p) || Node.isAsExpression(p) || Node.isNonNullExpression(p))) cur = p;
    else return cur;
  }
}

function detectDirentPath(sf: SourceFile, emit: Emit): void {
  const lists = new Set<Node>();
  const dirents = new Set<Node>();
  const isList = (e: Node): boolean => {
    const s = awaited(e);
    if (Node.isIdentifier(s)) { const d = decl(s); return !!d && lists.has(d); }
    if (isDirentProducer(s)) return true;
    if (Node.isCallExpression(s)) {
      const c = s.getExpression();
      return Node.isPropertyAccessExpression(c) && LIST_PRESERVING.has(c.getName()) && isList(c.getExpression());
    }
    return false;
  };
  // 1. variables and callback parameters that receive the list
  sf.forEachDescendant((n) => {
    if (!isDirentProducer(n)) return;
    const value = unwrapValue(n);
    const p = value.getParent();
    if (p && Node.isVariableDeclaration(p) && p.getInitializer() === value && Node.isIdentifier(p.getNameNode())) lists.add(p);
    const last = n.getArguments().at(-1);
    if (last && isFunctionLike(last) && (Node.isArrowFunction(last) || Node.isFunctionExpression(last))) {
      const param = last.getParameters()[1];
      if (param) lists.add(param);
    }
  });
  // 2. loop variables and array-callback parameters that receive one dirent
  sf.forEachDescendant((n) => {
    if (Node.isForOfStatement(n) && isList(n.getExpression())) {
      const init = n.getInitializer();
      if (Node.isVariableDeclarationList(init)) {
        const d = init.getDeclarations()[0];
        if (d && Node.isIdentifier(d.getNameNode())) dirents.add(d);
      }
      return;
    }
    if (Node.isCallExpression(n)) {
      const c = n.getExpression();
      if (Node.isPropertyAccessExpression(c) && ARRAY_CALLBACKS.has(c.getName()) && isList(c.getExpression())) {
        const cb = n.getArguments()[0];
        if (cb && (Node.isArrowFunction(cb) || Node.isFunctionExpression(cb))) {
          const param = cb.getParameters()[c.getName() === 'reduce' ? 1 : 0];
          if (param && Node.isIdentifier(param.getNameNode())) dirents.add(param);
        }
      }
    }
  });
  // 3. .path on one of those dirents, or directly on an element of the list
  sf.forEachDescendant((n) => {
    if (!Node.isPropertyAccessExpression(n) || n.getName() !== 'path') return;
    const obj = strip(n.getExpression());
    if (Node.isIdentifier(obj)) {
      const d = decl(obj);
      if (d && dirents.has(d)) emit(n, rule('NX-R017'), 'SAFE');
    }
  });
}

// ---- NX-R019: zlib stream .bytesRead ------------------------------------------------------------------------------

const ZLIB_CLASSES = new Set(['Deflate', 'Inflate', 'Gzip', 'Gunzip', 'DeflateRaw', 'InflateRaw', 'Unzip', 'BrotliCompress', 'BrotliDecompress']);
function isZlibStream(e: Node): boolean {
  const s = awaited(e);
  if (!Node.isCallExpression(s) && !Node.isNewExpression(s)) return false;
  const t = calleeTarget(s.getExpression());
  return !!t && t.module === 'zlib' && (t.member.startsWith('create') || ZLIB_CLASSES.has(t.member));
}

function detectZlibBytesRead(sf: SourceFile, emit: Emit): void {
  const streams = new Set<Node>();
  sf.forEachDescendant((n) => {
    if (Node.isVariableDeclaration(n) && Node.isIdentifier(n.getNameNode())) {
      const init = n.getInitializer();
      if (init && isZlibStream(init)) streams.add(n);
    }
  });
  sf.forEachDescendant((n) => {
    if (!Node.isPropertyAccessExpression(n) || n.getName() !== 'bytesRead') return;
    const obj = strip(n.getExpression());
    if (Node.isIdentifier(obj)) {
      const d = decl(obj);
      if (d && streams.has(d)) emit(n, rule('NX-R019'), 'SAFE');
    } else if (isZlibStream(obj)) emit(n, rule('NX-R019'), 'SAFE');
  });
}

// ---- NX-R025 process.config assignment, NX-R037 process.exitCode assignment ---------------------------------------------

function detectProcessAssignments(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isBinaryExpression(n)) return;
    const k = n.getOperatorToken().getKind();
    if (k < SyntaxKind.FirstAssignment || k > SyntaxKind.LastAssignment) return;
    const left = strip(n.getLeft());
    if (!Node.isPropertyAccessExpression(left) && !Node.isElementAccessExpression(left)) return;
    if (processMember(left) === 'config') { emit(n, rule('NX-R025'), 'SAFE'); return; }
    if (processMember(left) === 'exitCode') {
      if (k === SyntaxKind.EqualsToken && badExitValue(n.getRight())) emit(n, rule('NX-R037'), 'SAFE', 'REVIEW');
      return;
    }
    // process.config.variables.x = ...
    let cur: Node = left;
    while (Node.isPropertyAccessExpression(cur) || Node.isElementAccessExpression(cur)) {
      cur = strip(cur.getExpression());
      if (processMember(cur) === 'config') { emit(n, rule('NX-R025'), 'SAFE', 'REVIEW'); return; }
    }
  });
}

// ---- NX-R027 internal modules, NX-R028 punycode -------------------------------------------------------------------------

const INTERNAL_MODULES = new Set([
  '_stream_wrap', '_stream_readable', '_stream_writable', '_stream_duplex', '_stream_transform', '_stream_passthrough',
  '_tls_common', '_tls_wrap',
  '_http_agent', '_http_client', '_http_common', '_http_incoming', '_http_outgoing', '_http_server',
]);

function checkSpecifier(node: Node, spec: string, emit: Emit): void {
  const prefixed = spec.startsWith('node:');
  const bare = prefixed ? spec.slice(5) : spec;
  const binding: Confidence = prefixed ? 'SAFE' : 'REVIEW';
  if (INTERNAL_MODULES.has(bare)) emit(node, rule('NX-R027'), binding);
  else if (bare === 'punycode') emit(node, rule('NX-R028'), binding);
  else if (bare === 'domain') emit(node, rule('NX-R061'), binding);
}

function detectModuleSpecifiers(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (Node.isImportDeclaration(n) || Node.isExportDeclaration(n)) {
      const spec = n.getModuleSpecifierValue();
      if (spec) checkSpecifier(n, spec, emit);
      return;
    }
    if (Node.isImportEqualsDeclaration(n)) {
      const ref = n.getModuleReference();
      if (Node.isExternalModuleReference(ref)) {
        const s = staticString(ref.getExpression());
        if (s !== null) checkSpecifier(n, s, emit);
      }
      return;
    }
    if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      const isRequire = Node.isIdentifier(callee) && callee.getText() === 'require' && declarationsOf(callee).length === 0;
      if (!isRequire && callee.getKind() !== SyntaxKind.ImportKeyword) return;
      const s = staticString(n.getArguments()[0]);
      if (s !== null) checkSpecifier(n, s, emit);
    }
  });
}

// ---- NX-R034: unhandled promise rejection patterns -----------------------------------------------------------------------

function detectUnhandledRejections(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    // promise.then(onFulfilled);  with no rejection handler and the result dropped
    if (Node.isExpressionStatement(n)) {
      let e = strip(n.getExpression());
      if (Node.isVoidExpression(e)) e = strip(e.getExpression());
      if (Node.isCallExpression(e)) {
        const c = e.getExpression();
        if (Node.isPropertyAccessExpression(c) && c.getName() === 'then' && e.getArguments().length === 1) emit(e, rule('NX-R034'), 'SAFE');
      }
      return;
    }
    // new Promise(async (resolve, reject) => ...): a throw inside the executor is never caught
    if (Node.isNewExpression(n)) {
      const r = resolveExpression(n.getExpression());
      if (r.kind === 'global' && r.name === 'Promise') {
        const a = n.getArguments()[0];
        if (a && (Node.isArrowFunction(a) || Node.isFunctionExpression(a)) && a.isAsync()) emit(n, rule('NX-R034'), 'SAFE');
      }
      return;
    }
    // emitter.on('x', async () => ...): a rejection inside the listener is unhandled unless it handles its own errors
    if (Node.isCallExpression(n)) {
      const c = n.getExpression();
      if (Node.isPropertyAccessExpression(c) && ['on', 'once', 'addListener', 'prependListener'].includes(c.getName())) {
        const fn = n.getArguments().find((a) => (Node.isArrowFunction(a) || Node.isFunctionExpression(a)) && a.isAsync());
        if (fn) emit(n, rule('NX-R034'), 'SAFE', 'UNPROVEN');
      }
    }
  });
}

// ---- NX-R041: removed error codes ----------------------------------------------------------------------------------------

const REMOVED_CODES = new Set(['ERR_INVALID_CALLBACK', 'ERR_TLS_PSK_SET_IDENTIY_HINT_FAILED', 'ERR_CRYPTO_SCRYPT_INVALID_PARAMETER', 'ERR_REQUIRE_ESM']);
const isCodeAccess = (n: Node): boolean => {
  const s = strip(n);
  return (Node.isPropertyAccessExpression(s) && s.getName() === 'code') || (Node.isElementAccessExpression(s) && staticString(s.getArgumentExpression()) === 'code');
};
const CMP = new Set([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken, SyntaxKind.EqualsEqualsToken, SyntaxKind.ExclamationEqualsToken]);

function detectErrorCodes(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (Node.isBinaryExpression(n) && CMP.has(n.getOperatorToken().getKind())) {
      const l = n.getLeft();
      const r = n.getRight();
      const ls = staticString(strip(l));
      const rs = staticString(strip(r));
      if ((ls !== null && REMOVED_CODES.has(ls) && isCodeAccess(r)) || (rs !== null && REMOVED_CODES.has(rs) && isCodeAccess(l))) emit(n, rule('NX-R041'), 'SAFE');
      return;
    }
    if (Node.isCaseClause(n)) {
      const s = staticString(strip(n.getExpression()));
      const sw = n.getFirstAncestorByKind(SyntaxKind.SwitchStatement);
      if (s !== null && REMOVED_CODES.has(s) && sw && isCodeAccess(sw.getExpression())) emit(n, rule('NX-R041'), 'SAFE');
    }
  });
}

// ---- NX-R043: async stream implementation methods ---------------------------------------------------------------------------

const STREAM_BASES = new Set(['Readable', 'Writable', 'Duplex', 'Transform', 'PassThrough']);
const STREAM_METHODS = new Set(['_read', '_write', '_writev', '_final', '_destroy', '_construct', '_transform']);

function detectAsyncStreamMethods(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isClassDeclaration(n) && !Node.isClassExpression(n)) return;
    const ext = n.getExtends();
    if (!ext) return;
    const base = resolveExpression(ext.getExpression());
    if (base.kind !== 'module' || base.ref.module !== 'stream' || !base.ref.imported || !STREAM_BASES.has(base.ref.imported)) return;
    for (const m of n.getMethods()) {
      if (STREAM_METHODS.has(m.getName()) && m.isAsync()) emit(m, rule('NX-R043'), base.ref.confidence);
    }
  });
}

/** Every custom AST detector, in a fixed order. */
/** The global Error stack-trace API. A local binding named Error is not the global. */
function detectStackTraceApi(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isPropertyAccessExpression(n)) return;
    const name = n.getName();
    if (name !== 'captureStackTrace' && name !== 'prepareStackTrace') return;
    const r = resolveExpression(n.getExpression());
    if (r.kind === 'global' && r.name === 'Error') emit(n, rule('NX-R063'), 'REVIEW');
  });
}

/** DEP0144. The free CommonJS `module` binding, or a binding of the built-in module module. */
function detectModuleParent(sf: SourceFile, emit: Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isPropertyAccessExpression(n) || n.getName() !== 'parent') return;
    const obj = strip(n.getExpression());
    if (!Node.isIdentifier(obj)) return;
    if (obj.getText() === 'module' && declarationsOf(obj).length === 0) { emit(n, rule('NX-R062'), 'SAFE'); return; }
    const r = resolveExpression(obj);
    if (r.kind === 'module' && r.ref.module === 'module') emit(n, rule('NX-R062'), r.ref.confidence);
  });
}

function detectCommonJsEsmBlockers(sf: SourceFile, emit: Emit): void {
  const r = rule('NX-R064');
  sf.forEachDescendant((n) => {
    if (Node.isCallExpression(n)) {
      const callee = n.getExpression();
      const isRequire = Node.isIdentifier(callee) && callee.getText() === 'require' && declarationsOf(callee).length === 0;
      if (!isRequire) return;
      const spec = staticString(n.getArguments()[0]);
      if (spec !== null && spec.toLowerCase().endsWith('.json')) emit(n, r, 'SAFE');
      return;
    }
    if (Node.isIdentifier(n) && (n.getText() === '__dirname' || n.getText() === '__filename')) {
      const parent = n.getParent();
      if (parent && Node.isPropertyAccessExpression(parent) && parent.getNameNode() === n) return;
      if (parent && Node.isPropertyAssignment(parent) && parent.getNameNode() === n) return;
      if (parent && (Node.isParameterDeclaration(parent) || Node.isVariableDeclaration(parent) || Node.isFunctionDeclaration(parent) || Node.isClassDeclaration(parent)) && parent.getNameNode() === n) return;
      if (declarationsOf(n).length === 0) emit(n, r, 'SAFE');
    }
  });
}

function detectSharedSupertestAgent(sf: SourceFile, emit: Emit): void {
  const r = rule('NX-R065');
  sf.forEachDescendant((n) => {
    if (!Node.isVariableDeclaration(n) || !Node.isIdentifier(n.getNameNode())) return;
    const init = n.getInitializer();
    if (!init) return;
    const call = strip(init);
    if (!Node.isCallExpression(call)) return;
    const callee = strip(call.getExpression());
    const target = Node.isPropertyAccessExpression(callee) && callee.getName() === 'agent'
      ? resolveExpression(callee.getExpression())
      : resolveExpression(callee);
    if (target.kind === 'module' && target.ref.module === 'supertest' && target.ref.imported === null) {
      emit(n, r, target.ref.confidence);
    }
  });
}

export function runExtraDetectors(sf: SourceFile, emit: Emit): void {
  detectDirentPath(sf, emit);
  detectModuleParent(sf, emit);
  detectStackTraceApi(sf, emit);
  detectCommonJsEsmBlockers(sf, emit);
  detectSharedSupertestAgent(sf, emit);
  detectZlibBytesRead(sf, emit);
  detectProcessAssignments(sf, emit);
  detectModuleSpecifiers(sf, emit);
  detectUnhandledRejections(sf, emit);
  detectErrorCodes(sf, emit);
  detectAsyncStreamMethods(sf, emit);
}
