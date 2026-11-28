import { Node, SyntaxKind, type CallExpression, type NewExpression, type SourceFile, type TemplateExpression } from 'ts-morph';
import type { Confidence } from '../core/confidence.js';
import { declarationsOf, resolveExpression, resolveIdentifier, staticString } from '../core/binding.js';
import { calleeTarget, isFunctionLike, strip } from './checks.js';
import { ruleById, type DetectRule } from './rules.js';
import { T38_RULES } from './t38-rules.js';
import { REMOVED_NODE24_FLAGS, flagsIn } from './t38-flags.js';

/**
 * T38 custom detectors (source code) for NX-R049 to NX-R060, plus one supplement to NX-R042 (secureProtocol). Pure functions of one
 * parsed file: no file system, no network. A finding carries a node (its line is reported), a rule and a binding confidence; the rule's
 * own `confidence` is the cap. Nothing here keeps or returns source text.
 *
 * Every detector that names a Node.js API goes through `calleeTarget` / `resolveExpression`, so a local `http`, `child_process`, `fs`,
 * `Buffer` or `process` is never reported. Where the receiver or an option cannot be read the site is reported as UNPROVEN, not dropped.
 */
export type T38Emit = (node: Node, rule: DetectRule, binding: Confidence, cap?: Confidence) => void;

type Call = CallExpression | NewExpression;
const rule = (id: string): DetectRule => {
  const r = T38_RULES.find((x) => x.id === id) ?? ruleById(id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
};

const isGlobal = (n: Node, name: string): boolean => {
  const r = resolveExpression(strip(n));
  return r.kind === 'global' && r.name === name;
};
const processMember = (n: Node): string | null => {
  const s = strip(n);
  if (!Node.isPropertyAccessExpression(s)) return null;
  return isGlobal(s.getExpression(), 'process') ? s.getName() : null;
};
const propName = (n: Node): string | null => {
  const s = strip(n);
  if (Node.isPropertyAccessExpression(s)) return s.getName();
  if (Node.isElementAccessExpression(s)) return staticString(s.getArgumentExpression());
  return null;
};
/** The initialiser of a plain `const|let|var x = <init>` that an identifier refers to; undefined when it is anything else. */
function initializerOf(id: Node): Node | undefined {
  const s = strip(id);
  if (!Node.isIdentifier(s)) return undefined;
  const d = declarationsOf(s)[0];
  if (!d || !Node.isVariableDeclaration(d) || !Node.isIdentifier(d.getNameNode())) return undefined;
  const init = d.getInitializer();
  return init ? strip(init) : undefined;
}
/** The property assignment (or shorthand) named `name` in an object literal. */
function objProp(obj: Node, name: string): Node | undefined {
  if (!Node.isObjectLiteralExpression(obj)) return undefined;
  const p = obj.getProperty(name);
  if (p) return p;
  return obj.getProperties().find((x) => Node.isPropertyAssignment(x) && staticString(x.getNameNode()) === name);
}
const hasSpread = (obj: Node): boolean => Node.isObjectLiteralExpression(obj) && obj.getProperties().some((p) => Node.isSpreadAssignment(p));
const propInit = (p: Node | undefined): Node | undefined => (p && Node.isPropertyAssignment(p) ? (p.getInitializer() ? strip(p.getInitializer()!) : undefined) : undefined);
const isAssignmentOp = (k: SyntaxKind): boolean => k >= SyntaxKind.FirstAssignment && k <= SyntaxKind.LastAssignment;

/** An object literal for an argument: the literal itself, or the literal a plain variable was initialised with. */
function objectArg(a: Node | undefined): Node | undefined {
  if (!a) return undefined;
  const s = strip(a);
  if (Node.isObjectLiteralExpression(s)) return s;
  const init = initializerOf(s);
  return init && Node.isObjectLiteralExpression(init) ? init : undefined;
}

// ---- NX-R049: requests with the global agent -------------------------------------------------------------------------

function detectGlobalAgent(sf: SourceFile, emit: T38Emit): void {
  // A file that assigns http.globalAgent or https.globalAgent has set the agent itself.
  let configured = false;
  sf.forEachDescendant((n) => {
    if (!Node.isBinaryExpression(n) || !isAssignmentOp(n.getOperatorToken().getKind())) return;
    const l = strip(n.getLeft());
    if (!Node.isPropertyAccessExpression(l) || l.getName() !== 'globalAgent') return;
    const b = resolveExpression(l.getExpression());
    if (b.kind === 'module' && b.ref.imported === null && (b.ref.module === 'http' || b.ref.module === 'https')) configured = true;
  });
  if (configured) return;
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const t = calleeTarget(n.getExpression());
    if (!t || (t.module !== 'http' && t.module !== 'https') || (t.member !== 'request' && t.member !== 'get')) return;
    for (const a of n.getArguments()) {
      const o = objectArg(a);
      if (o && objProp(o, 'agent')) return; // an explicit agent (including agent: false)
    }
    emit(n, rule('NX-R049'), t.confidence);
  });
}

// ---- NX-R050: assertions on V8 JSON.parse error text --------------------------------------------------------------------

const V8_JSON_TEXT = /Unexpected (?:token|end of JSON input|non-whitespace character after JSON|string in JSON|number in JSON)|in JSON at position|is not valid JSON|JSON input|Expected property name or|Bad control character in string literal|Unterminated string in JSON/i;
const MATCHERS = new Set(['toThrow', 'toThrowError', 'toMatch', 'toContain', 'toBe', 'toEqual', 'toStrictEqual', 'toMatchObject', 'toHaveProperty', 'toThrowErrorMatchingSnapshot',
  'include', 'includes', 'contain', 'contains', 'equal', 'equals', 'eql', 'match', 'matches', 'string', 'throw', 'throws', 'rejects', 'doesNotThrow', 'strictEqual', 'deepStrictEqual', 'deepEqual', 'ok',
  'test', 'exec', 'startsWith', 'endsWith', 'indexOf', 'search', 'is', 'rejectedWith', 'throwWith']);
const COMPARISONS = new Set([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken, SyntaxKind.EqualsEqualsToken, SyntaxKind.ExclamationEqualsToken]);

function v8JsonText(n: Node): boolean {
  if (Node.isRegularExpressionLiteral(n)) return V8_JSON_TEXT.test(n.getText());
  const s = staticString(n);
  return s !== null && V8_JSON_TEXT.test(s);
}
/** Is this literal used where an error message is matched or compared? */
function usedAsMessageMatch(n: Node): boolean {
  let cur: Node = n;
  let p = cur.getParent();
  while (p && (Node.isParenthesizedExpression(p) || Node.isAsExpression(p))) { cur = p; p = p.getParent(); }
  if (!p) return false;
  if (Node.isCallExpression(p) && p.getArguments().includes(cur as never)) {
    const c = strip(p.getExpression());
    const name = Node.isPropertyAccessExpression(c) ? c.getName() : Node.isIdentifier(c) ? c.getText() : null;
    return name !== null && MATCHERS.has(name);
  }
  if (Node.isBinaryExpression(p) && COMPARISONS.has(p.getOperatorToken().getKind())) return true;
  if (Node.isPropertyAssignment(p) && p.getInitializer() === cur) {
    const key = staticString(p.getNameNode()) ?? p.getName();
    const obj = p.getParent();
    const call = obj?.getParent();
    return (key === 'message' || key === 'name') && !!call && Node.isCallExpression(call) && call.getArguments().includes(obj as never);
  }
  return false;
}

function detectJsonMessages(sf: SourceFile, emit: T38Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isStringLiteral(n) && !Node.isNoSubstitutionTemplateLiteral(n) && !Node.isRegularExpressionLiteral(n)) return;
    if (v8JsonText(n) && usedAsMessageMatch(n)) emit(n, rule('NX-R050'), 'SAFE');
  });
}

// ---- NX-R051: floating calls of in-file async functions ---------------------------------------------------------------------

function isAsyncFunctionIdentifier(id: Node): boolean {
  const s = strip(id);
  if (!Node.isIdentifier(s)) return false;
  return declarationsOf(s).some((d) => {
    if (Node.isFunctionDeclaration(d)) return d.isAsync() && !d.isGenerator();
    if (Node.isVariableDeclaration(d) && Node.isIdentifier(d.getNameNode())) {
      const init = d.getInitializer();
      const i = init ? strip(init) : undefined;
      return !!i && (Node.isArrowFunction(i) || Node.isFunctionExpression(i)) && i.isAsync();
    }
    return false;
  });
}
function isAsyncThisMethod(callee: Node): boolean {
  const c = strip(callee);
  if (!Node.isPropertyAccessExpression(c) || strip(c.getExpression()).getKind() !== SyntaxKind.ThisKeyword) return false;
  const cls = c.getFirstAncestor((a) => Node.isClassDeclaration(a) || Node.isClassExpression(a));
  if (!cls || !(Node.isClassDeclaration(cls) || Node.isClassExpression(cls))) return false;
  const m = cls.getMethod(c.getName());
  return !!m && m.isAsync();
}

function detectFloatingAsync(sf: SourceFile, emit: T38Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isExpressionStatement(n)) return;
    const e = n.getExpression(); // not stripped: void x(), await x() and parentheses are not statements of this shape
    if (!Node.isCallExpression(e)) return;
    const callee = e.getExpression();
    if (isAsyncFunctionIdentifier(callee) || isAsyncThisMethod(callee)) emit(e, rule('NX-R051'), 'SAFE');
  });
}

// ---- NX-R053: extensionless relative specifiers in ES modules ------------------------------------------------------------------

const RELATIVE = /^\.{1,2}(?:\/|$)/;
const LOADABLE_EXTENSION = /\.(?:m?js|cjs|json|node|wasm|[cm]?ts|[jt]sx)$/i;
/** True when a relative specifier names a directory or a file without an extension Node can load. */
export function specifierNeedsExtension(spec: string): boolean {
  if (!RELATIVE.test(spec)) return false;
  const clean = spec.split(/[?#]/)[0]!;
  if (clean.endsWith('/') || /(?:^|\/)\.{1,2}$/.test(clean)) return true;
  return !LOADABLE_EXTENSION.test(clean.slice(clean.lastIndexOf('/') + 1));
}

function detectEsmSpecifiers(sf: SourceFile, emit: T38Emit): void {
  const ext = /\.[a-z]+$/i.exec(sf.getFilePath())?.[0].toLowerCase() ?? '';
  const staticChecked = ext === '.mjs' || ext === '.mts' || ext === '.js' || ext === '.jsx';
  sf.forEachDescendant((n) => {
    if (staticChecked && (Node.isImportDeclaration(n) || Node.isExportDeclaration(n))) {
      if (n.isTypeOnly()) return;
      const spec = n.getModuleSpecifierValue();
      if (spec !== undefined && specifierNeedsExtension(spec)) emit(n, rule('NX-R053'), 'SAFE');
      return;
    }
    if (Node.isCallExpression(n) && n.getExpression().getKind() === SyntaxKind.ImportKeyword) {
      const spec = staticString(n.getArguments()[0]);
      if (spec !== null && specifierNeedsExtension(spec)) emit(n, rule('NX-R053'), 'SAFE');
    }
  });
}

// ---- NX-R054: spawn of a .bat or .cmd without a shell -----------------------------------------------------------------------------

const BAT_CMD = /\.(?:bat|cmd)["']?\s*$/i;
/** Strings the end of an expression is known to have: string literals, branches of a conditional, a const's value, path.join/resolve, the tail of a template or `+`. */
function endings(n: Node, depth = 0): string[] {
  if (depth > 3) return [];
  const e = strip(n);
  const s = staticString(e);
  if (s !== null) return [s];
  if (Node.isTemplateExpression(e)) return [e.getTemplateSpans().at(-1)?.getLiteral().getLiteralText() ?? ''];
  if (Node.isConditionalExpression(e)) return [...endings(e.getWhenTrue(), depth + 1), ...endings(e.getWhenFalse(), depth + 1)];
  if (Node.isBinaryExpression(e) && e.getOperatorToken().getKind() === SyntaxKind.PlusToken) return endings(e.getRight(), depth + 1);
  if (Node.isIdentifier(e)) { const i = initializerOf(e); return i ? endings(i, depth + 1) : []; }
  if (Node.isCallExpression(e)) {
    const t = calleeTarget(e.getExpression());
    if (t && t.module === 'path' && (t.member === 'join' || t.member === 'resolve')) { const last = e.getArguments().at(-1); return last ? endings(last, depth + 1) : []; }
  }
  return [];
}

function detectSpawnBat(sf: SourceFile, emit: T38Emit): void {
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const t = calleeTarget(n.getExpression());
    if (!t || t.module !== 'child_process' || (t.member !== 'spawn' && t.member !== 'spawnSync')) return;
    const args = n.getArguments();
    if (args.length === 0 || !endings(args[0]!).some((s) => BAT_CMD.test(s))) return;
    // spawn(cmd, [args], [options]) or spawn(cmd, options)
    const second = args[1] ? strip(args[1]) : undefined;
    let opts: Node | undefined;
    if (second && (Node.isObjectLiteralExpression(second) || (Node.isIdentifier(second) && Node.isObjectLiteralExpression(initializerOf(second) ?? second)))) opts = second;
    else if (args[2]) opts = strip(args[2]);
    if (!opts) { emit(n, rule('NX-R054'), t.confidence); return; }
    const o = objectArg(opts);
    if (!o) { emit(n, rule('NX-R054'), t.confidence, 'UNPROVEN'); return; }
    const p = objProp(o, 'shell');
    if (!p) { emit(n, rule('NX-R054'), t.confidence, hasSpread(o) ? 'UNPROVEN' : undefined); return; }
    const v = propInit(p);
    if (!v) { emit(n, rule('NX-R054'), t.confidence, 'UNPROVEN'); return; } // shorthand or accessor
    if (v.getKind() === SyntaxKind.TrueKeyword || Node.isStringLiteral(v) || Node.isNoSubstitutionTemplateLiteral(v)) return; // a shell is set
    if (v.getKind() === SyntaxKind.FalseKeyword || v.getKind() === SyntaxKind.NullKeyword || (Node.isIdentifier(v) && v.getText() === 'undefined')) { emit(n, rule('NX-R054'), t.confidence); return; }
    emit(n, rule('NX-R054'), t.confidence, 'UNPROVEN');
  });
}

// ---- NX-R055: http servers without explicit timeouts ------------------------------------------------------------------------------

const SERVER_TIMEOUTS = ['requestTimeout', 'headersTimeout', 'keepAliveTimeout'];
function detectServerTimeouts(sf: SourceFile, emit: T38Emit): void {
  let configured = false;
  sf.forEachDescendant((n) => {
    if (!Node.isBinaryExpression(n) || !isAssignmentOp(n.getOperatorToken().getKind())) return;
    const name = propName(n.getLeft());
    if (name !== null && SERVER_TIMEOUTS.includes(name)) configured = true;
  });
  if (configured) return;
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const t = calleeTarget(n.getExpression());
    if (!t || (t.module !== 'http' && t.module !== 'https') || t.member !== 'createServer') return;
    for (const a of n.getArguments()) {
      const o = objectArg(a);
      if (o && SERVER_TIMEOUTS.some((k) => objProp(o, k))) return;
    }
    emit(n, rule('NX-R055'), t.confidence);
  });
}

// ---- NX-R056: removed flags in code ----------------------------------------------------------------------------------------------

const staticStrings = (n: Node | undefined): string[] => {
  if (!n) return [];
  const e = strip(n);
  if (Node.isArrayLiteralExpression(e)) return e.getElements().flatMap((x) => { const s = staticString(strip(x)); return s === null ? [] : [s]; });
  const s = staticString(e);
  return s === null ? [] : [s];
};
const isNodeBinary = (n: Node): boolean => {
  const e = strip(n);
  if (processMember(e) === 'execPath' || processMember(e) === 'argv0') return true;
  const s = staticString(e);
  return s !== null && /(?:^|[\\/])node(?:\.exe)?$/i.test(s.trim());
};

function detectRemovedFlagsInCode(sf: SourceFile, emit: T38Emit): void {
  const hit = (n: Node, confidence: Confidence) => emit(n, rule('NX-R056'), confidence);
  sf.forEachDescendant((n) => {
    if (Node.isCallExpression(n)) {
      const t = calleeTarget(n.getExpression());
      if (!t || t.module !== 'child_process') return;
      const args = n.getArguments();
      if (['fork', 'spawn', 'spawnSync', 'execFile', 'execFileSync'].includes(t.member)) {
        for (const a of args) {
          const o = objectArg(a);
          if (!o) continue;
          if (staticStrings(propInit(objProp(o, 'execArgv'))).some((s) => flagsIn(s).length > 0)) return hit(n, t.confidence);
          const env = objectArg(propInit(objProp(o, 'env')));
          if (env && staticStrings(propInit(objProp(env, 'NODE_OPTIONS'))).some((s) => flagsIn(s).length > 0)) return hit(n, t.confidence);
        }
        // spawn('node', ['--flag', 'app.js']) and spawn(process.execPath, [...]); fork passes its array to the script, not to node
        if (t.member !== 'fork' && args[0] && isNodeBinary(args[0])) {
          const list = args.slice(1).find((a) => Node.isArrayLiteralExpression(strip(a)));
          if (list && staticStrings(list).some((s) => flagsIn(s).length > 0)) return hit(n, t.confidence);
        }
      }
      if ((t.member === 'exec' || t.member === 'execSync') && args[0]) {
        const cmd = staticString(strip(args[0])) ?? (Node.isTemplateExpression(strip(args[0])) ? (strip(args[0]) as TemplateExpression).getHead().getLiteralText() : null);
        if (cmd !== null && /(?:^|[\s/\\])node(?:\.exe)?\s/i.test(cmd) && flagsIn(cmd).length > 0) return hit(n, t.confidence);
      }
      return;
    }
    // process.env.NODE_OPTIONS = '--flag'
    if (Node.isBinaryExpression(n) && n.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
      const l = strip(n.getLeft());
      if (propName(l) === 'NODE_OPTIONS') {
        const base = Node.isPropertyAccessExpression(l) || Node.isElementAccessExpression(l) ? strip(l.getExpression()) : null;
        if (base && Node.isPropertyAccessExpression(base) && base.getName() === 'env' && isGlobal(base.getExpression(), 'process')) {
          const s = staticString(strip(n.getRight()));
          if (s !== null && flagsIn(s).length > 0) hit(n, 'SAFE');
        }
      }
    }
  });
}
// ---- NX-R057: ERR_REQUIRE_ESM fallbacks ---------------------------------------------------------------------------------------------

const isHandlerNode = (n: Node): boolean => Node.isCatchClause(n) || Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isFunctionDeclaration(n) || Node.isMethodDeclaration(n);

function detectRequireEsmFallback(sf: SourceFile, emit: T38Emit): void {
  const done = new Set<Node>();
  sf.forEachDescendant((n) => {
    if (!Node.isStringLiteral(n) && !Node.isNoSubstitutionTemplateLiteral(n)) return;
    if (staticString(n) !== 'ERR_REQUIRE_ESM') return;
    const handler = n.getFirstAncestor(isHandlerNode);
    if (!handler || done.has(handler)) return;
    const importsDynamically = handler.getDescendantsOfKind(SyntaxKind.CallExpression).some((c) => c.getExpression().getKind() === SyntaxKind.ImportKeyword);
    if (!importsDynamically) return;
    done.add(handler);
    emit(handler, rule('NX-R057'), 'SAFE');
  });
}

// ---- NX-R058: Node version gates --------------------------------------------------------------------------------------------------------

function isVersionRead(n: Node): boolean {
  if (!Node.isPropertyAccessExpression(n) && !Node.isElementAccessExpression(n)) return false;
  const name = propName(n);
  if (name === 'version') return processMember(n) === 'version' || (Node.isElementAccessExpression(n) && isGlobal(n.getExpression(), 'process'));
  if (name !== 'node') return false;
  const base = strip(n.getExpression());
  return propName(base) === 'versions' && (Node.isPropertyAccessExpression(base) || Node.isElementAccessExpression(base)) && isGlobal(base.getExpression(), 'process');
}
const isConsoleCall = (c: Node): boolean => {
  const e = strip(c);
  return Node.isPropertyAccessExpression(e) && isGlobal(e.getExpression(), 'console');
};

function isInsideConsoleLogArg(n: Node): boolean {
  let cur: Node | undefined = n;
  while (cur) {
    const parent = cur.getParent();
    if (!parent) return false;
    if (Node.isCallExpression(parent)) {
      return parent.getArguments().includes(cur as never) && isConsoleCall(parent.getExpression());
    }
    if (
      (Node.isBinaryExpression(parent) && parent.getOperatorToken().getKind() === SyntaxKind.PlusToken) ||
      Node.isTemplateSpan(parent) ||
      Node.isTemplateExpression(parent) ||
      Node.isParenthesizedExpression(parent)
    ) {
      cur = parent;
      continue;
    }
    return false;
  }
  return false;
}

function detectVersionGates(sf: SourceFile, emit: T38Emit): void {
  sf.forEachDescendant((n) => {
    if (!isVersionRead(n)) return;
    // An assignment target is not a read (a test stubbing process.version).
    const p = n.getParent();
    if (p && Node.isBinaryExpression(p) && p.getLeft() === n && p.getOperatorToken().getKind() === SyntaxKind.EqualsToken) return;
    if (isInsideConsoleLogArg(n)) return;
    if (p && Node.isPropertyAssignment(p) && p.getInitializer() === n) return;
    emit(n, rule('NX-R058'), 'SAFE');
  });
}

// ---- NX-R059: global fetch-family polyfills ---------------------------------------------------------------------------------------------

const FETCH_GLOBALS = new Set(['fetch', 'AbortController', 'Headers', 'FormData', 'Blob', 'Request', 'Response']);
const POLYFILL_PACKAGES = ['node-fetch/polyfill', 'isomorphic-fetch', 'whatwg-fetch', 'cross-fetch/polyfill', 'isomorphic-unfetch', 'abort-controller/polyfill', 'formdata-polyfill', 'fetch-blob/polyfill'];
const isGlobalObject = (n: Node): boolean => isGlobal(n, 'global') || isGlobal(n, 'globalThis');

/** Does an enclosing condition test that the global is missing, so the assignment never replaces the native one? */
function guardedByMissingCheck(n: Node, name: string): boolean {
  const g = `(?:global|globalThis)?\\.?${name}`;
  const re = new RegExp(`(?:!\\(?${g}\\b|typeof\\s+(?:global\\.|globalThis\\.)?${name}\\s*(?:===|==)\\s*['"]undefined['"]|typeof\\s+(?:global\\.|globalThis\\.)?${name}\\s*(?:!==|!=)\\s*['"]function['"]|${g}\\s*(?:===|==)\\s*undefined|!\\(\\s*['"]${name}['"]\\s+in\\s+(?:global|globalThis)\\s*\\))`);
  for (let cur: Node | undefined = n.getParent(); cur; cur = cur.getParent()) {
    if (Node.isIfStatement(cur) && re.test(cur.getExpression().getText().replace(/\s+/g, ' '))) return true;
    if (Node.isConditionalExpression(cur) && re.test(cur.getCondition().getText().replace(/\s+/g, ' '))) return true;
    if (isFunctionLike(cur) || Node.isFunctionDeclaration(cur)) return false;
  }
  return false;
}

function detectFetchPolyfills(sf: SourceFile, emit: T38Emit): void {
  const r = rule('NX-R059');
  sf.forEachDescendant((n) => {
    if (Node.isBinaryExpression(n) && n.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
      const l = strip(n.getLeft());
      const name = propName(l);
      if (name === null || !FETCH_GLOBALS.has(name) || !(Node.isPropertyAccessExpression(l) || Node.isElementAccessExpression(l)) || !isGlobalObject(l.getExpression())) return;
      const right = strip(n.getRight());
      if (Node.isBinaryExpression(right) && [SyntaxKind.BarBarToken, SyntaxKind.QuestionQuestionToken].includes(right.getOperatorToken().getKind()) && propName(strip(right.getLeft())) === name) return;
      if (guardedByMissingCheck(n, name)) return;
      emit(n, r, 'SAFE');
      return;
    }
    if (Node.isCallExpression(n)) {
      const c = strip(n.getExpression());
      if (Node.isPropertyAccessExpression(c) && isGlobal(c.getExpression(), 'Object')) {
        const args = n.getArguments();
        if (!args[0] || !isGlobalObject(args[0])) return;
        if (c.getName() === 'assign') {
          for (const a of args.slice(1)) {
            const o = strip(a);
            const names = Node.isObjectLiteralExpression(o) ? o.getProperties().flatMap((p) => (Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p) ? [p.getName()] : [])) : [];
            const hitName = names.find((x) => FETCH_GLOBALS.has(x));
            if (hitName && !guardedByMissingCheck(n, hitName)) return emit(n, r, 'SAFE');
          }
        } else if (c.getName() === 'defineProperty') {
          const name = staticString(args[1] ? strip(args[1]) : undefined);
          if (name !== null && FETCH_GLOBALS.has(name) && !guardedByMissingCheck(n, name)) emit(n, r, 'SAFE');
        }
      }
    }
  });
  // import 'whatwg-fetch';  require('isomorphic-fetch');  (a side-effect import, the module value is not used)
  const matches = (spec: string): boolean => POLYFILL_PACKAGES.some((p) => spec === p || spec.startsWith(`${p}/`));
  for (const d of sf.getImportDeclarations()) {
    if (!d.getImportClause() && matches(d.getModuleSpecifierValue())) emit(d, r, 'SAFE');
  }
  sf.forEachDescendant((n) => {
    if (!Node.isExpressionStatement(n)) return;
    const e = strip(n.getExpression());
    if (!Node.isCallExpression(e)) return;
    const callee = e.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'require' || declarationsOf(callee).length > 0) return;
    const spec = staticString(e.getArguments()[0]);
    if (spec !== null && matches(spec)) emit(e, r, 'SAFE');
  });
}

// ---- NX-R060: fs.exists and Buffer#slice -------------------------------------------------------------------------------------------------

const BUFFER_FACTORIES = new Set(['from', 'alloc', 'allocUnsafe', 'allocUnsafeSlow', 'concat']);
function isBufferClass(n: Node): boolean {
  const r = resolveExpression(n);
  return (r.kind === 'global' && r.name === 'Buffer') || (r.kind === 'module' && r.ref.module === 'buffer' && r.ref.imported === 'Buffer');
}
function isBufferValue(e: Node, depth = 0): boolean {
  if (depth > 2) return false;
  let s = strip(e);
  if (Node.isAwaitExpression(s)) s = strip(s.getExpression());
  if (Node.isIdentifier(s)) {
    const d = declarationsOf(s)[0];
    if (!d || !Node.isVariableDeclaration(d) || d.getVariableStatement()?.getDeclarationKind() !== 'const') return false;
    const init = d.getInitializer();
    return !!init && isBufferValue(init, depth + 1);
  }
  if (!Node.isCallExpression(s)) return false;
  const c = strip(s.getExpression());
  if (Node.isPropertyAccessExpression(c) && BUFFER_FACTORIES.has(c.getName()) && isBufferClass(c.getExpression())) return true;
  const t = calleeTarget(c);
  if (t && t.module === 'crypto' && t.member === 'randomBytes' && s.getArguments().length === 1) return true;
  if (t && t.module === 'fs' && t.member === 'readFileSync' && s.getArguments().length === 1) return true;
  return false;
}

function detectFsExistsAndSlice(sf: SourceFile, emit: T38Emit): void {
  const r = rule('NX-R060');
  const fsRef = (base: Node): { confidence: Confidence } | null => {
    const b = resolveExpression(base);
    return b.kind === 'module' && b.ref.imported === null && b.ref.module === 'fs' ? { confidence: b.ref.confidence } : null;
  };
  sf.forEachDescendant((n) => {
    if (Node.isPropertyAccessExpression(n) || Node.isElementAccessExpression(n)) {
      const name = propName(n);
      if (name === 'exists') { const f = fsRef(n.getExpression()); if (f) emit(n, r, f.confidence); }
      return;
    }
    if (Node.isImportSpecifier(n)) {
      const mod = n.getImportDeclaration().getModuleSpecifierValue().replace(/^node:/, '');
      if (mod === 'fs' && n.getNameNode().getText() === 'exists') emit(n, r, 'SAFE');
      return;
    }
    if (Node.isBindingElement(n)) {
      const pattern = n.getParent();
      const decl = pattern?.getParent();
      if (!pattern || !Node.isObjectBindingPattern(pattern) || !decl || !Node.isVariableDeclaration(decl) || n.getDotDotDotToken()) return;
      const init = decl.getInitializer();
      const f = init ? fsRef(init) : null;
      if (f && (n.getPropertyNameNode()?.getText() ?? n.getNameNode().getText()) === 'exists') emit(n, r, f.confidence);
      return;
    }
    if (Node.isCallExpression(n)) {
      const c = strip(n.getExpression());
      if (Node.isPropertyAccessExpression(c) && c.getName() === 'slice' && isBufferValue(c.getExpression())) emit(n, r, 'SAFE');
    }
  });
}

// ---- NX-R042 supplement: secureProtocol with a legacy protocol method -------------------------------------------------------------------

const TLS_CALLS: Record<string, string[]> = {
  tls: ['connect', 'createServer', 'createSecureContext'],
  https: ['createServer', 'request', 'get', 'Agent'],
  http2: ['createSecureServer', 'connect'],
};
const LEGACY_METHOD = /^(?:SSLv2|SSLv3|TLSv1|TLSv1_1)(?:_(?:client|server))?_method$/;
const SECURE_PROTOCOL_MESSAGE = 'The secureProtocol option selects a legacy protocol method (TLS 1.0, TLS 1.1 or SSL). secureProtocol is the legacy way to pick a protocol and cannot set a minimum and a maximum separately. Node 24 bundles OpenSSL 3.5 at security level 2 and the OpenSSL minor line can change inside one Node major, so a handshake that worked can be refused. Test TLS handshakes against every peer on the exact target build, and agree any protocol change with security.';

function detectSecureProtocol(sf: SourceFile, emit: T38Emit): void {
  const base = ruleById('NX-R042');
  if (!base) return;
  const r: DetectRule = { ...base, message: SECURE_PROTOCOL_MESSAGE };
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n) && !Node.isNewExpression(n)) return;
    const t = calleeTarget((n as Call).getExpression());
    if (!t || !(TLS_CALLS[t.module] ?? []).includes(t.member)) return;
    for (const a of (n as Call).getArguments()) {
      const o = objectArg(a);
      const v = o ? staticString(propInit(objProp(o, 'secureProtocol'))) : null;
      if (v !== null && LEGACY_METHOD.test(v)) return emit(n, r, t.confidence);
    }
  });
}

/** Every T38 source detector, in a fixed order. */
export function runT38Detectors(sf: SourceFile, emit: T38Emit): void {
  detectGlobalAgent(sf, emit);
  detectJsonMessages(sf, emit);
  detectFloatingAsync(sf, emit);
  detectEsmSpecifiers(sf, emit);
  detectSpawnBat(sf, emit);
  detectServerTimeouts(sf, emit);
  detectRemovedFlagsInCode(sf, emit);
  detectRequireEsmFallback(sf, emit);
  detectVersionGates(sf, emit);
  detectFetchPolyfills(sf, emit);
  detectFsExistsAndSlice(sf, emit);
  detectSecureProtocol(sf, emit);
}
