import { Node, SyntaxKind, type CallExpression, type NewExpression } from 'ts-morph';
import type { Confidence } from '../core/confidence.js';
import { declarationsOf, resolveExpression, resolveIdentifier, staticString } from '../core/binding.js';
import type { CallCheck, DetectRule, Severity } from './rules.js';

/**
 * Per-rule call checks (T21, T27). Each takes one call or `new` that already resolved to a Node.js module member
 * and decides whether the arguments make it a finding. Pure: nothing here touches the file system.
 */
export interface Target { module: string; member: string; confidence: Confidence }

export type CheckOutcome =
  | { kind: 'none' }
  | { kind: 'hit'; confidence: Confidence; severity?: Severity }
  | { kind: 'unproven' };
export const NONE: CheckOutcome = { kind: 'none' };
const hit = (confidence: Confidence): CheckOutcome => ({ kind: 'hit', confidence });
const UNPROVEN: CheckOutcome = { kind: 'unproven' };

type Call = CallExpression | NewExpression;

export const isFunctionLike = (n: Node | undefined): boolean => !!n && (Node.isArrowFunction(n) || Node.isFunctionExpression(n));
const isNullish = (n: Node): boolean => n.getKind() === SyntaxKind.NullKeyword || (Node.isIdentifier(n) && n.getText() === 'undefined');

/** Strip parentheses, `!`, `as`, `satisfies` and type assertions. */
export function strip(n: Node): Node {
  let cur = n;
  for (;;) {
    if (Node.isParenthesizedExpression(cur) || Node.isNonNullExpression(cur) || Node.isAsExpression(cur) || Node.isSatisfiesExpression(cur) || Node.isTypeAssertion(cur)) cur = cur.getExpression();
    else return cur;
  }
}

/** A numeric literal, with an optional leading minus. null when `n` is not one. */
export function numberValue(n: Node | undefined): number | null {
  if (!n) return null;
  const e = strip(n);
  if (Node.isNumericLiteral(e)) return Number(e.getLiteralValue());
  if (Node.isPrefixUnaryExpression(e) && e.getOperatorToken() === SyntaxKind.MinusToken) {
    const o = strip(e.getOperand());
    if (Node.isNumericLiteral(o)) return -Number(o.getLiteralValue());
  }
  return null;
}

const stringValue = (n: Node | undefined): string | null => (n ? staticString(strip(n)) : null);

/** The property assignment named `name` in an object literal, or undefined. A spread makes the object unreadable: see hasSpread. */
function prop(obj: Node, name: string): Node | undefined {
  if (!Node.isObjectLiteralExpression(obj)) return undefined;
  const p = obj.getProperty(name);
  return p;
}
const hasSpread = (obj: Node): boolean => Node.isObjectLiteralExpression(obj) && obj.getProperties().some((p) => Node.isSpreadAssignment(p));
function initOf(p: Node | undefined): Node | undefined {
  if (!p) return undefined;
  if (Node.isPropertyAssignment(p)) { const i = p.getInitializer(); return i ? strip(i) : undefined; }
  return undefined;
}

/** What does this callee refer to? A named import, a destructured require, a namespace member, the global Buffer or the global process. */
export function calleeTarget(callee: Node): Target | null {
  if (Node.isIdentifier(callee)) {
    const r = resolveIdentifier(callee);
    if (r.kind === 'module' && r.ref.imported !== null) return { module: r.ref.module, member: r.ref.imported, confidence: r.ref.confidence };
    if (r.kind === 'global' && r.name === 'Buffer') return { module: 'buffer', member: 'Buffer', confidence: 'SAFE' };
    return null;
  }
  let member: string | null = null;
  let objNode: Node | null = null;
  if (Node.isPropertyAccessExpression(callee)) { member = callee.getName(); objNode = callee.getExpression(); }
  else if (Node.isElementAccessExpression(callee)) { member = staticString(callee.getArgumentExpression()); objNode = callee.getExpression(); }
  if (member === null || objNode === null) return null;
  const base = resolveExpression(objNode);
  if (base.kind === 'module' && base.ref.imported === null) return { module: base.ref.module, member, confidence: base.ref.confidence };
  if (base.kind === 'global' && base.name === 'process') return { module: 'process', member, confidence: 'SAFE' };
  if (base.kind === 'global' && (base.name === 'globalThis' || base.name === 'global') && member === 'Buffer') return { module: 'buffer', member: 'Buffer', confidence: 'SAFE' };
  return null;
}

function checkRmdir(call: Call, target: Target): CheckOutcome {
  const args = call.getArguments();
  if (args.length < 2) return NONE;
  const a1 = args[1];
  if (Node.isObjectLiteralExpression(a1)) {
    const p = a1.getProperty('recursive') ?? a1.getProperties().find((x) => Node.isPropertyAssignment(x) && staticString(x.getNameNode()) === 'recursive');
    if (p) {
      if (Node.isPropertyAssignment(p)) {
        const init = p.getInitializer();
        const unwrapped = init ? strip(init) : undefined;
        if (unwrapped?.getKind() === SyntaxKind.TrueKeyword) return hit('SAFE');
        if (unwrapped?.getKind() === SyntaxKind.FalseKeyword) return hasSpread(a1) ? UNPROVEN : NONE;
      }
      return UNPROVEN;
    }
    return hasSpread(a1) ? UNPROVEN : NONE;
  }
  if (isFunctionLike(a1)) return NONE;
  const sync = target.member === 'rmdirSync' || target.module === 'fs/promises';
  return sync || args.length >= 3 ? UNPROVEN : NONE; // two arguments with a name is almost always (path, callback)
}

function checkSpawn(call: Call, target: Target): CheckOutcome {
  const args = call.getArguments();
  if (args.length < 3) return NONE;
  const [, a1, a2] = args;
  if (isFunctionLike(a2) || Node.isObjectLiteralExpression(a1)) return NONE;
  const argsConfidence: Confidence = Node.isArrayLiteralExpression(a1) ? 'SAFE' : 'REVIEW';
  if (Node.isObjectLiteralExpression(a2)) {
    const p = a2.getProperty('shell');
    if (!p) return hasSpread(a2) ? UNPROVEN : NONE;
    if (Node.isPropertyAssignment(p)) {
      const init = p.getInitializer();
      if (init && (init.getKind() === SyntaxKind.FalseKeyword || isNullish(init))) return NONE;
      if (init && (init.getKind() === SyntaxKind.TrueKeyword || Node.isStringLiteral(init))) return hit(argsConfidence);
    }
    return hit('REVIEW');
  }
  // Options passed as a variable. execFile(file, args, callback) is common, so a lone identifier there is treated as the callback.
  if (target.member === 'execFile' && args.length === 3 && Node.isIdentifier(a2)) return NONE;
  return UNPROVEN;
}

/** url.format(x): only a string argument is the deprecated shape. A legacy URL object or a WHATWG URL is fine. */
function checkUrlFormat(call: Call): CheckOutcome {
  const args = call.getArguments();
  if (args.length !== 1) return NONE; // url.format(URL, options) is the WHATWG form
  const a0 = strip(args[0]);
  if (Node.isStringLiteral(a0) || Node.isNoSubstitutionTemplateLiteral(a0) || Node.isTemplateExpression(a0)) return hit('SAFE');
  if (Node.isObjectLiteralExpression(a0) || Node.isNewExpression(a0)) return NONE;
  if (Node.isIdentifier(a0)) {
    const decl = declarationsOf(a0)[0];
    if (decl && Node.isVariableDeclaration(decl)) {
      const init = decl.getInitializer();
      if (init) {
        const i = strip(init);
        if (Node.isObjectLiteralExpression(i) || Node.isNewExpression(i)) return NONE;
        if (Node.isStringLiteral(i) || Node.isNoSubstitutionTemplateLiteral(i) || Node.isTemplateExpression(i)) return hit('SAFE');
        if (Node.isCallExpression(i)) {
          const t = calleeTarget(i.getExpression());
          if (t && t.module === 'url' && t.member === 'parse') return NONE; // a parsed object; the parse call is reported by NX-R003
        }
      }
    }
  }
  return hit('REVIEW');
}

/** fs.truncate(fd, ...): is the first argument a file descriptor? */
function checkTruncateFd(call: Call): CheckOutcome {
  const args = call.getArguments();
  if (args.length === 0) return NONE;
  const a0 = strip(args[0]);
  if (numberValue(a0) !== null) return hit('SAFE');
  if (Node.isStringLiteral(a0) || Node.isNoSubstitutionTemplateLiteral(a0) || Node.isTemplateExpression(a0)) return NONE;
  if (Node.isBinaryExpression(a0) && a0.getOperatorToken().getKind() === SyntaxKind.PlusToken) return NONE; // path concatenation
  if (Node.isPropertyAccessExpression(a0) && a0.getName() === 'fd') return hit('REVIEW');
  if (Node.isIdentifier(a0)) {
    const decl = declarationsOf(a0)[0];
    if (decl && Node.isVariableDeclaration(decl)) {
      const init = decl.getInitializer();
      if (init) {
        let i = strip(init);
        if (Node.isAwaitExpression(i)) i = strip(i.getExpression());
        if (Node.isPropertyAccessExpression(i) && i.getName() === 'fd') return hit('REVIEW');
        if (Node.isCallExpression(i)) {
          const t = calleeTarget(i.getExpression());
          if (t && t.module === 'fs' && (t.member === 'openSync' || t.member === 'open')) return hit('REVIEW');
          if (t && t.module === 'fs/promises' && t.member === 'open') return hit('REVIEW');
        }
        if (Node.isStringLiteral(i) || Node.isNoSubstitutionTemplateLiteral(i) || Node.isTemplateExpression(i)) return NONE;
      }
    }
    if (decl && Node.isParameterDeclaration(decl)) {
      // fs.open(path, flags, (err, fd) => { fs.truncate(fd, ...) })
      const fn = decl.getParent();
      const argOf = fn && fn.getParent();
      if (fn && argOf && Node.isCallExpression(argOf) && isFunctionLike(fn)) {
        const t = calleeTarget(argOf.getExpression());
        const params = Node.isArrowFunction(fn) || Node.isFunctionExpression(fn) ? fn.getParameters() : [];
        if (t && t.module === 'fs' && t.member === 'open' && params[1] === decl) return hit('REVIEW');
      }
    }
  }
  return UNPROVEN;
}

function checkDnsLookupOptions(call: Call): CheckOutcome {
  const a1 = call.getArguments()[1];
  if (!a1 || isFunctionLike(a1)) return NONE;
  const opts = strip(a1);
  if (!Node.isObjectLiteralExpression(opts)) return NONE;
  const bad = (name: string, test: (v: Node) => boolean): boolean => {
    const v = initOf(prop(opts, name));
    return !!v && test(v);
  };
  const isBool = (v: Node) => v.getKind() === SyntaxKind.TrueKeyword || v.getKind() === SyntaxKind.FalseKeyword;
  const isLiteral = (v: Node) => numberValue(v) !== null || Node.isStringLiteral(v) || Node.isNoSubstitutionTemplateLiteral(v) || isBool(v) || v.getKind() === SyntaxKind.NullKeyword;
  const wrongFamily = (v: Node): boolean => {
    const n = numberValue(v);
    if (n !== null) return ![0, 4, 6].includes(n);
    const s = stringValue(v);
    if (s !== null) return s !== 'IPv4' && s !== 'IPv6';
    return isBool(v) || v.getKind() === SyntaxKind.NullKeyword;
  };
  const wrongBool = (v: Node): boolean => isLiteral(v) && !isBool(v);
  const wrongHints = (v: Node): boolean => isLiteral(v) && numberValue(v) === null;
  return bad('family', wrongFamily) || bad('all', wrongBool) || bad('verbatim', wrongBool) || bad('hints', wrongHints) ? hit('SAFE') : NONE;
}

const isLocalhostString = (s: string): boolean => s.toLowerCase() === 'localhost' || /^https?:\/\/localhost([:/?#]|$)/i.test(s);

function checkResolutionOrder(call: Call, target: Target): CheckOutcome {
  const args = call.getArguments();
  if (target.module === 'dns' || target.module === 'dns/promises') {
    // dns.lookup(host, [options,] callback): with two arguments the second is the callback. dns/promises has no callback.
    const a1 = target.module === 'dns' && args.length === 2 ? undefined : args[1];
    if (a1 && !isFunctionLike(a1)) {
      const o = strip(a1);
      if (numberValue(o) !== null) return hit('REVIEW'); // legacy family number: no order given
      if (!Node.isObjectLiteralExpression(o)) return NONE; // options held in a variable: not examined
      if (o.getProperty('verbatim') || o.getProperty('order')) return NONE;
      const fam = numberValue(initOf(prop(o, 'family')));
      if (fam === 4 || fam === 6) return NONE; // one family only: the order cannot matter
      if (hasSpread(o)) return NONE;
    }
    return hit('REVIEW');
  }
  // net / tls / http / https client calls to the literal host "localhost"
  for (const a of args) {
    const e = strip(a);
    const s = stringValue(e);
    if (s !== null && isLocalhostString(s)) return hit('REVIEW');
    if (Node.isObjectLiteralExpression(e)) {
      if (e.getProperty('lookup')) continue;
      for (const name of ['host', 'hostname']) {
        const v = stringValue(initOf(prop(e, name)));
        if (v !== null && isLocalhostString(v)) return hit('REVIEW');
      }
    }
  }
  return NONE;
}

const LEGACY_DIGESTS = new Set(['md4', 'md2', 'mdc2', 'whirlpool']);
const LEGACY_SIGN_ALGS = new Set(['rsa-sha1', 'sha1', 'dss1']);
const LEGACY_CIPHER = /^(des|des-(cbc|ecb|cfb|cfb1|cfb8|ofb)|bf|bf-.+|blowfish|cast|cast5(-.+)?|idea(-.+)?|rc2(-.+)?|rc4(-.+)?|rc5(-.+)?|seed(-.+)?)$/;

function checkOpenssl3(call: Call, target: Target): CheckOutcome {
  const args = call.getArguments();
  const a0 = stringValue(args[0])?.toLowerCase() ?? null;
  switch (target.member) {
    case 'createHash': case 'createHmac':
      return a0 !== null && LEGACY_DIGESTS.has(a0) ? hit('SAFE') : NONE;
    case 'createSign': case 'createVerify':
      if (a0 === null) return NONE;
      if (LEGACY_DIGESTS.has(a0)) return hit('SAFE');
      return LEGACY_SIGN_ALGS.has(a0) ? hit('REVIEW') : NONE;
    case 'createCipheriv': case 'createDecipheriv':
      return a0 !== null && LEGACY_CIPHER.test(a0) ? hit('SAFE') : NONE;
    case 'generateKeyPair': case 'generateKeyPairSync': {
      if (a0 !== 'rsa' && a0 !== 'dsa') return NONE;
      const o = args[1] ? strip(args[1]) : undefined;
      const bits = o ? numberValue(initOf(prop(o, 'modulusLength'))) : null;
      return bits !== null && bits < 2048 ? hit('SAFE') : NONE;
    }
    case 'createDiffieHellman': {
      const bits = numberValue(args[0]);
      return bits !== null && bits < 2048 ? hit('SAFE') : NONE;
    }
    case 'pbkdf2': return missingPbkdf2Digest(args, true);
    case 'pbkdf2Sync': return missingPbkdf2Digest(args, false);
    default: return NONE;
  }
}

/**
 * DEP0009: pbkdf2(Sync) without a digest throws. A string at the digest position is present.
 * pbkdf2's fifth argument is the callback when there is no sixth argument.
 */
function missingPbkdf2Digest(args: Node[], async: boolean): CheckOutcome {
  if (args.length < 4) return NONE;
  const digestAt = (index: number): CheckOutcome => {
    const raw = args[index];
    if (!raw) return hit('SAFE');
    const d = strip(raw);
    if (stringValue(d) !== null) return NONE;
    if (isNullish(d)) return hit('SAFE');
    return NONE;
  };
  if (!async) return digestAt(4);
  if (args.length >= 6) return digestAt(4);
  const fifth = args[4];
  if (fifth && stringValue(strip(fifth)) !== null) return NONE;
  return hit('SAFE');
}

function checkGcm(call: Call): CheckOutcome {
  const args = call.getArguments();
  const alg = stringValue(args[0]);
  if (alg === null || !/gcm/i.test(alg)) return NONE;
  const opts = args[3] ? strip(args[3]) : undefined;
  if (!opts) return hit('REVIEW');
  if (!Node.isObjectLiteralExpression(opts)) return UNPROVEN;
  if (opts.getProperty('authTagLength')) return NONE;
  return hasSpread(opts) ? UNPROVEN : hit('REVIEW');
}

function checkPkcs1(call: Call): CheckOutcome {
  const a0 = call.getArguments()[0];
  if (!a0) return NONE;
  const o = strip(a0);
  if (!Node.isObjectLiteralExpression(o)) return NONE;
  const v = initOf(prop(o, 'padding'));
  if (!v) return NONE;
  const named = (Node.isPropertyAccessExpression(v) && v.getName() === 'RSA_PKCS1_PADDING') || (Node.isIdentifier(v) && v.getText() === 'RSA_PKCS1_PADDING');
  return named ? hit('SAFE') : NONE;
}

function checkTlsOptions(call: Call): CheckOutcome {
  for (const a of call.getArguments()) {
    const o = strip(a);
    if (!Node.isObjectLiteralExpression(o)) continue;
    const minV = stringValue(initOf(prop(o, 'minVersion')));
    if (minV === 'TLSv1' || minV === 'TLSv1.1') return hit('REVIEW');
    const ciphers = stringValue(initOf(prop(o, 'ciphers')));
    if (ciphers !== null && /SECLEVEL/i.test(ciphers)) return hit('REVIEW');
    if (prop(o, 'minDHSize') || prop(o, 'dhparam') || prop(o, 'secureOptions')) return hit('REVIEW');
  }
  return NONE;
}

function checkExitLiteral(call: Call): CheckOutcome {
  const a0 = call.getArguments()[0];
  return a0 && badExitValue(a0) ? hit('REVIEW') : NONE;
}

/** A literal that Node 20 no longer coerces to an integer exit code: boolean, object, array, float, non-integer string. */
export function badExitValue(n: Node): boolean {
  const e = strip(n);
  if (e.getKind() === SyntaxKind.TrueKeyword || e.getKind() === SyntaxKind.FalseKeyword) return true;
  if (Node.isObjectLiteralExpression(e) || Node.isArrayLiteralExpression(e)) return true;
  const num = numberValue(e);
  if (num !== null) return !Number.isInteger(num);
  const s = stringValue(e);
  return s !== null && !/^-?\d+$/.test(s.trim());
}

/** Dispatch on the check a rule asks for. `rule.check` is the default; `check` overrides it for an extra target. */
export function runCheck(rule: DetectRule, call: Call, target: Target, check: CallCheck | undefined = rule.check): CheckOutcome {
  switch (check) {
    case 'buffer-constructor': return hit('SAFE');
    case 'rmdir-recursive': return checkRmdir(call, target);
    case 'spawn-shell-args': return checkSpawn(call, target);
    case 'url-format-string': return checkUrlFormat(call);
    case 'truncate-fd': return checkTruncateFd(call);
    case 'new-only': return Node.isNewExpression(call) ? hit('SAFE') : NONE;
    case 'call-without-new': return Node.isCallExpression(call) ? hit('SAFE') : NONE;
    case 'multiple-resolves': return stringValue(call.getArguments()[0]) === 'multipleResolves' ? hit('SAFE') : NONE;
    case 'dns-lookup-options': return checkDnsLookupOptions(call);
    case 'resolution-order': return checkResolutionOrder(call, target);
    case 'openssl3-legacy': return checkOpenssl3(call, target);
    case 'gcm-tag-length': return checkGcm(call);
    case 'pkcs1-padding': return checkPkcs1(call);
    case 'tls-options': return checkTlsOptions(call);
    case 'exit-code-literal': return checkExitLiteral(call);
    case 'any-call': return hit('SAFE');
    default: return NONE;
  }
}
