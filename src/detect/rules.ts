import type { Confidence } from '../core/confidence.js';
import { T38_RULES } from './t38-rules.js';

export type Severity = 'must-fix' | 'requires-testing' | 'verify' | 'recommended';
export const SEVERITY_ORDER: Severity[] = ['must-fix', 'requires-testing', 'verify', 'recommended'];

/** Extra checks for rules that fire on a call rather than on a property access. */
export type CallCheck =
  | 'buffer-constructor' | 'rmdir-recursive' | 'spawn-shell-args'
  | 'url-format-string' | 'truncate-fd' | 'new-only' | 'call-without-new' | 'multiple-resolves'
  | 'dns-lookup-options' | 'resolution-order' | 'openssl3-legacy' | 'gcm-tag-length' | 'pkcs1-padding'
  | 'tls-options' | 'exit-code-literal' | 'any-call';

/** What a member rule may refine per finding (T26): a different severity, confidence or message for a recognised shape. */
export type MemberRefine = 'process-binding';

export interface DetectRule {
  id: string;
  /** Node module (without the node: prefix), or 'process' for the global. */
  module: string;
  /** Member names that trigger the rule. */
  members: string[];
  /** Further module and member pairs that trigger the same rule (for example fs/promises). */
  extra?: Array<{ module: string; members: string[]; shape?: 'member' | 'call'; check?: CallCheck }>;
  /** 'member' (default): any use of the member. 'call': only a call or `new`, further narrowed by `check`. */
  shape?: 'member' | 'call';
  check?: CallCheck;
  refine?: MemberRefine;
  severity: Severity;
  sinceMajor: number;
  message: string;
  source: string;
  /** The highest confidence a finding of this rule can have. A finding takes the weaker of this and its binding confidence. */
  confidence: Confidence;
  /** What this rule cannot see. Printed in reports as an explicit blind-spot list. */
  limitations: string[];
}

const DEP = (code: string): string => `https://nodejs.org/api/deprecations.html#DEP${code}`;
const PER_FILE = 'Analysis is per file: a re-export, wrapper or alias defined in another file is not followed.';
const NO_DEPS = 'Usage inside dependencies (node_modules) is not scanned.';

/**
 * Detect-only rules. Each cites where the change is documented. 'must-fix' is used only where the removal was
 * confirmed in official Node.js pages; everything else is 'requires-testing', 'verify' or 'recommended'.
 */
export const RULES: DetectRule[] = [
  { id: 'NX-R001', module: 'crypto', members: ['createCipher', 'createDecipher'], severity: 'must-fix', sinceMajor: 22,
    message: 'crypto.createCipher/createDecipher were removed in Node 22. Replacement needs a key-derivation and IV decision; data encrypted by the old API cannot be read by naive replacement code. Security review required.',
    source: 'https://nodejs.org/en/blog/migrations/v20-to-v22', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R002', module: 'tls', members: ['createSecurePair', 'SecurePair'], severity: 'must-fix', sinceMajor: 24,
    message: 'tls.createSecurePair (DEP0064) and tls.SecurePair (DEP0043) were removed in Node 24. TLSSocket is a single duplex stream with a different shape than the pair, so the replacement is a design change, not a rename. Detect only.',
    source: 'https://nodejs.org/api/deprecations.html#DEP0064', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'No rewrite is offered: SecurePair exposes cleartext and encrypted streams, TLSSocket does not.'] },
  { id: 'NX-R003', module: 'url', members: ['parse', 'resolve'], extra: [{ module: 'url', members: ['format'], shape: 'call', check: 'url-format-string' }], severity: 'requires-testing', sinceMajor: 24,
    message: 'url.parse() (DEP0169) is an application deprecation with a runtime warning in Node 24, and url.resolve() and url.format(urlString) call it internally. Prefer the WHATWG URL class; parsing differences (relative URLs, host and path normalisation) need tests. url.format(urlObject) and url.format(new URL(...)) are not deprecated and are not reported.',
    source: 'https://nodejs.org/api/deprecations.html#DEP0169', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Does not decide whether the argument is a relative URL; the WHATWG replacement differs there.', 'url.format is reported only when its first argument is a string or template literal (SAFE) or an expression of unknown type (REVIEW).'] },
  { id: 'NX-R004', module: 'buffer', members: ['SlowBuffer'], severity: 'requires-testing', sinceMajor: 24,
    message: 'SlowBuffer emits a runtime deprecation warning in Node 24. Use Buffer.allocUnsafeSlow().',
    source: 'https://nodejs.org/en/blog/release/v24.0.0', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R005', module: 'fs', members: ['F_OK', 'R_OK', 'W_OK', 'X_OK'], severity: 'recommended', sinceMajor: 24,
    message: 'fs.F_OK/R_OK/W_OK/X_OK are deprecated in Node 24. Use fs.constants.F_OK etc.',
    source: 'https://nodejs.org/en/blog/release/v24.0.0', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R006', module: 'process', members: ['assert'], severity: 'must-fix', sinceMajor: 23,
    message: 'process.assert was removed in Node 23. Use node:assert.',
    source: 'https://nodejs.org/en/blog/migrations/v22-to-v24', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R007', module: 'util', members: ['_extend'], severity: 'verify', sinceMajor: 22,
    message: 'util._extend (DEP0060) is runtime-deprecated in Node 22. The deprecations page names Object.assign and does not state equivalence for a non-object source. nexus.util-extend rewrites only a two-argument call whose second argument is an object literal.',
    source: 'https://nodejs.org/api/deprecations.html', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R008', module: 'util', members: ['log'], severity: 'must-fix', sinceMajor: 23,
    message: 'util.log was removed in Node 23 (DEP0059, End-of-Life). The old output was a timestamped line; replace it with the service logger, or console.log with an explicit timestamp. Not rewritten: the timestamp format may be read by log pipelines.',
    source: 'https://nodejs.org/api/deprecations.html#DEP0059', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Detect only: no recipe picks the replacement logger or the timestamp format.'] },
  { id: 'NX-R009', module: 'util', members: ['isArray'],
    severity: 'verify', sinceMajor: 22,
    message: 'util.isArray (DEP0044) is runtime-deprecated in Node 22 and is not removed (still present in Node 24). nexus.util-is-array rewrites it to Array.isArray. The other util.isXxx helpers were removed in Node 23 and are reported by NX-R016.',
    source: 'https://nodejs.org/api/deprecations.html#DEP0044', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  // T21: detect-only rules confirmed on https://nodejs.org/api/deprecations.html and the official release posts, read on 28 Nov 2026.
  { id: 'NX-R012', module: 'buffer', members: ['Buffer'], shape: 'call', check: 'buffer-constructor', severity: 'requires-testing', sinceMajor: 10,
    message: 'Buffer() and new Buffer() (DEP0005) are runtime-deprecated for application code (not node_modules) since Node 10. The replacement depends on the argument type: a number needs Buffer.alloc (or allocUnsafe), a string, array or Buffer needs Buffer.from. NEXUS never rewrites this; decide per call site.',
    source: 'https://nodejs.org/api/deprecations.html', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Argument types are not known (no cross-file types), so no replacement is proposed.', 'Without --pending-deprecation Node only warns for code outside node_modules.'] },
  { id: 'NX-R013', module: 'process', members: ['binding'], refine: 'process-binding', severity: 'verify', sinceMajor: 16,
    message: 'process.binding() is for Node.js internal code only (DEP0111). The Node 16.0.0 release notes list runtime deprecation of access to the http_parser, url, crypto, signal_wrap, v8 and async_wrap bindings, and process.binding("util") returns only type checkers. The deprecations page lists DEP0111 itself as documentation-only. Replace with the public API; which one depends on the binding name. A call with one of the six names as a string literal is reported as must-fix (see the Node 24 release notes: those six bindings were unexposed).',
    source: 'https://nodejs.org/en/blog/release/v16.0.0', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Other binding names, or a name that is not a string literal, stay at REVIEW and verify: their behaviour in Node 24 was not confirmed.', 'process.binding is unavailable when the permission model is enabled (per the deprecations page).'] },
  { id: 'NX-R014', module: 'fs', members: ['rmdir', 'rmdirSync'], extra: [{ module: 'fs/promises', members: ['rmdir'] }], shape: 'call', check: 'rmdir-recursive', severity: 'requires-testing', sinceMajor: 16,
    message: 'The recursive option of fs.rmdir, fs.rmdirSync and fs.promises.rmdir (DEP0147) is runtime-deprecated since Node 16 and was removed (End-of-Life) in Node 25. Use fs.rm(path, { recursive: true, force: true }) or the Sync or promises form. Not a must-fix for a Node 24 target; it blocks a later move to 25 or newer.',
    source: 'https://nodejs.org/api/deprecations.html', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'An options argument that is not an object literal cannot be read; those calls are reported as unproven.', 'fs.rm differs from rmdir for missing paths and files; the rewrite is manual.'] },
  { id: 'NX-R015', module: 'child_process', members: ['spawn', 'execFile'], shape: 'call', check: 'spawn-shell-args', severity: 'requires-testing', sinceMajor: 24,
    message: 'Passing an args array to child_process.spawn or execFile together with the shell option (DEP0190) is runtime-deprecated in Node 24: the arguments are not escaped, only space-separated, which can lead to shell injection. Remove the shell option or build one escaped command string.',
    source: 'https://nodejs.org/api/deprecations.html', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Options passed as a variable cannot be read; those calls are reported as unproven.', 'spawnSync and execFileSync are not named on the deprecations page and are not detected.', 'exec has no args array and is not covered by DEP0190.'] },
  // T27 (Phase 2b). Every rule below cites an official Node.js page (deprecations, release post, API docs) that was read on 28 Nov 2026;
  // where a detail is not official it is said in `limitations` and in the KB `unconfirmed` list.
  { id: 'NX-R016', module: 'util', members: ['isBoolean', 'isBuffer', 'isDate', 'isError', 'isFunction', 'isNull', 'isNullOrUndefined', 'isNumber', 'isObject', 'isPrimitive', 'isRegExp', 'isString', 'isSymbol', 'isUndefined'],
    severity: 'must-fix', sinceMajor: 23,
    message: 'util.isBoolean, isBuffer, isDate, isError, isFunction, isNull, isNullOrUndefined, isNumber, isObject, isPrimitive, isRegExp, isString, isSymbol and isUndefined were removed in Node 23 (DEP0045 to DEP0058, End-of-Life). nexus.util-is-buffer and nexus.util-is-typeof rewrite the call shapes that are provably equivalent; every other use needs a manual replacement (typeof, instanceof, Array.isArray, Buffer.isBuffer, util.types).',
    source: DEP('0045'), confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'util.isArray is not in this rule: it is still present in Node 24 (NX-R009).'] },
  { id: 'NX-R018', module: 'fs', members: ['truncate', 'truncateSync'], shape: 'call', check: 'truncate-fd', severity: 'must-fix', sinceMajor: 24,
    message: 'fs.truncate(fd, ...) and fs.truncateSync(fd, ...) with a file descriptor were removed in Node 24 (DEP0081, End-of-Life) and now throw. Use fs.ftruncate / fs.ftruncateSync for descriptors. Detect only: whether the first argument is a descriptor is a provenance question.',
    source: DEP('0081'), confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Reported when the first argument is a number literal (SAFE), a variable assigned from fs.open / openSync or a .fd property (REVIEW). Any other first argument that is not a string or template literal is reported as unproven.', 'fs.promises.truncate takes a path and is not reported.'] },
  { id: 'NX-R020', module: 'tls', members: ['parseCertString'], severity: 'must-fix', sinceMajor: 18,
    message: 'tls.parseCertString (DEP0076) was removed in Node 18. Parse the certificate subject string yourself (for example with URLSearchParams) or use X509Certificate.',
    source: DEP('0076'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS] },
  { id: 'NX-R021', module: 'module', members: ['createRequireFromPath'], severity: 'must-fix', sinceMajor: 16,
    message: 'module.createRequireFromPath (DEP0130) was removed in Node 16. Use module.createRequire(filename).',
    source: DEP('0130'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Only the node:module import or require is followed; the CommonJS `module` object is not the node:module module.'] },
  { id: 'NX-R022', module: 'timers', members: ['enroll', 'unenroll', 'active', '_unrefActive'], severity: 'must-fix', sinceMajor: 24,
    message: 'timers.enroll, timers.unenroll, timers.active and timers._unrefActive (DEP0095, DEP0096, DEP0126, DEP0127) were removed in Node 24. The replacements (setTimeout / clearTimeout / timeout.refresh) do not behave the same; each use needs a decision.',
    source: DEP('0095'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'timers/promises is a different module and is not reported.'] },
  { id: 'NX-R023', module: 'net', members: ['_setSimultaneousAccepts'], severity: 'must-fix', sinceMajor: 24,
    message: 'net._setSimultaneousAccepts (DEP0121) was removed in Node 24. It had an effect only on Windows. tls Server.prototype.setOptions (DEP0122, also removed in 24, use setSecureContext) is not detected because it needs the receiver type.',
    source: DEP('0121'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Server.prototype.setOptions is a common method name and cannot be attributed to a tls.Server without types.'] },
  { id: 'NX-R024', module: 'crypto', members: ['DEFAULT_ENCODING'], extra: [{ module: 'crypto.constants', members: ['ALPN_ENABLED'] }], severity: 'must-fix', sinceMajor: 20,
    message: 'crypto.DEFAULT_ENCODING and crypto.constants.ALPN_ENABLED were removed in Node 20 (DEP0091; v20.0.0 release notes). Reading them now gives undefined, which can propagate silently. Pass an explicit encoding.',
    source: DEP('0091'), confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'The obsolete SSL_OP_* constants removed in the same release are not named in the release notes and are not detected.'] },
  { id: 'NX-R026', module: 'process', members: ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener'], shape: 'call', check: 'multiple-resolves', severity: 'recommended', sinceMajor: 18,
    message: "The process 'multipleResolves' event (DEP0160) is runtime-deprecated since Node 18 and reached End-of-Life in Node 25. Remove the handler; do not rely on the event to detect double resolution.",
    source: DEP('0160'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Reported only when the event name is a string literal.'] },
  { id: 'NX-R029', module: 'crypto', members: ['fips'], severity: 'recommended', sinceMajor: 23,
    message: 'crypto.fips (DEP0093) is runtime-deprecated since Node 23. Use crypto.getFips() and crypto.setFips(). setFips cannot be called from a worker thread.',
    source: DEP('0093'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'The End-of-Life row of DEP0093 is not released; this is a deprecation, not a removal.'] },
  { id: 'NX-R030', module: 'crypto', members: ['Hash', 'Hmac'], extra: [{ module: 'fs', members: ['Stats'] }], shape: 'call', check: 'new-only', severity: 'recommended', sinceMajor: 22,
    message: 'new crypto.Hash(), new crypto.Hmac() and new fs.Stats() (DEP0179, DEP0181, DEP0180) are runtime-deprecated since Node 22. Use crypto.createHash(), crypto.createHmac() and the result of fs.stat.',
    source: DEP('0179'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'A class you declare yourself with the same name is not reported (binding is proven through the import).', 'The End-of-Life rows are not released.'] },
  { id: 'NX-R031', module: 'zlib', members: ['Deflate', 'Inflate', 'Gzip', 'Gunzip', 'DeflateRaw', 'InflateRaw', 'Unzip', 'BrotliCompress', 'BrotliDecompress'], extra: [{ module: 'repl', members: ['REPLServer'] }], shape: 'call', check: 'call-without-new', severity: 'recommended', sinceMajor: 24,
    message: 'Calling the node:zlib classes (DEP0184) and node:repl REPLServer (DEP0185) without new is runtime-deprecated in Node 24; REPLServer without new reaches End-of-Life in Node 25. Add new. Not auto-rewritten by NEXUS: the call shape is the only difference, but the rule is detect-only until an owner decides.',
    source: DEP('0184'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Adding `new` is behaviour-preserving for these classes per the deprecations page; no recipe exists yet.'] },
  { id: 'NX-R032', module: 'dns', members: ['lookup'], extra: [{ module: 'dns/promises', members: ['lookup'] }], shape: 'call', check: 'dns-lookup-options', severity: 'must-fix', sinceMajor: 18,
    message: 'dns.lookup and dnsPromises.lookup no longer coerce option types since Node 18 (DEP0153, End-of-Life): family must be 0, 4, 6 (or "IPv4" / "IPv6" where the docs allow), all and verbatim must be booleans, hints a number. A string or number literal where a boolean is expected now throws ERR_INVALID_ARG_TYPE.',
    source: DEP('0153'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Only literal option values are judged; a value taken from a variable is not reported.', 'dns.Resolver and dns.resolve* have no such option and are not reported.'] },
  { id: 'NX-R033', module: 'dns', members: ['lookup'], extra: [{ module: 'net', members: ['connect', 'createConnection'], shape: 'call', check: 'resolution-order' }, { module: 'tls', members: ['connect'], shape: 'call', check: 'resolution-order' }, { module: 'http', members: ['request', 'get'], shape: 'call', check: 'resolution-order' }, { module: 'https', members: ['request', 'get'], shape: 'call', check: 'resolution-order' }, { module: 'dns/promises', members: ['lookup'] }], shape: 'call', check: 'resolution-order', severity: 'requires-testing', sinceMajor: 17,
    message: 'Since Node 17 dns.lookup returns addresses in resolver order (verbatim), so "localhost" can resolve to ::1 before 127.0.0.1, and since Node 20 clients try several addresses (autoSelectFamily). This site looks up a name without setting the result order, or connects to the literal host "localhost". Record what the resolver returns on the target host and set the order explicitly (dns.setDefaultResultOrder or --dns-result-order) if it matters.',
    source: 'https://nodejs.org/api/dns.html#dnslookuphostname-options-callback', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'The effect depends on DNS and the network of the host, which a static scan cannot see.', 'The global fetch and new URL() with a localhost host are not examined.', 'A host value held in a variable is not examined.'] },
  { id: 'NX-R035', module: 'crypto', members: ['createHash', 'createHmac', 'createSign', 'createVerify', 'createCipheriv', 'createDecipheriv', 'generateKeyPair', 'generateKeyPairSync', 'createDiffieHellman', 'pbkdf2', 'pbkdf2Sync'], shape: 'call', check: 'openssl3-legacy', severity: 'requires-testing', sinceMajor: 17,
    message: 'OpenSSL 3 (Node 17 and later; Node 24 bundles 3.5 with security level 2) disables legacy algorithms by default (md4, md2, mdc2, whirlpool, DES, Blowfish, CAST, IDEA, RC2, RC4, RC5, SEED) and rejects RSA, DSA and DH keys shorter than 2048 bits. crypto.pbkdf2 and pbkdf2Sync without a digest (DEP0009, End-of-Life) throw a TypeError; do not guess the old SHA-1 default. Use a supported algorithm, or plan the legacy provider with security sign-off; changing an algorithm changes stored data and interoperability.',
    source: 'https://nodejs.org/en/blog/release/v17.0.0', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Only string and number literals are judged.', 'The legacy-provider algorithm list comes from the OpenSSL project documentation, not from nodejs.org (second-hand); ripemd160 is not reported because its membership is not confirmed.', 'Single-DES names are matched exactly (des, des-cbc, des-ecb, des-cfb, des-ofb); 3DES (des-ede3) is in the default provider and is not reported.'] },
  { id: 'NX-R036', module: 'async_hooks', members: ['AsyncLocalStorage', 'AsyncResource', 'createHook', 'executionAsyncResource'], severity: 'requires-testing', sinceMajor: 24,
    message: 'AsyncLocalStorage uses AsyncContextFrame by default in Node 24 (release notes). Correlation IDs and APM or OpenTelemetry context can propagate differently. This is an inventory of where async context is used, not a defect: test trace and correlation-ID propagation end to end.',
    source: 'https://nodejs.org/en/blog/release/v24.0.0', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Context propagation through dependencies (APM agents, loggers) is not visible.', 'Unrelated to whether the code is correct on 24; it lists what to test.'] },
  { id: 'NX-R037', module: 'process', members: ['exit'], shape: 'call', check: 'exit-code-literal', severity: 'must-fix', sinceMajor: 20,
    message: 'process.exit() and process.exitCode no longer coerce non-integer values since Node 20 (DEP0164, End-of-Life). A boolean, object, float or non-integer string literal now throws. Pass an integer.',
    source: DEP('0164'), confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Integer strings are still accepted. A value taken from a variable is not examined.', 'The exact error thrown was not re-read from an official page.'] },
  { id: 'NX-R038', module: 'v8', members: ['serialize', 'deserialize'], severity: 'requires-testing', sinceMajor: 18,
    message: 'The v8.serialize() wire format changed in Node 18 (V8 10.1): earlier Node versions cannot deserialize data written by newer ones, while newer ones can read the old format. If serialized data is shared between old and new instances (cache, queue, database), plan a rolling-upgrade order; rollback is unsafe once new-format data is written.',
    source: 'https://nodejs.org/en/blog/release/v18.0.0', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Inventory only: whether the data crosses versions is a deployment fact.', 'Later V8 upgrades may change the format again; not checked for 20, 22 and 24.'] },
  { id: 'NX-R039', module: 'crypto', members: ['createDecipheriv'], shape: 'call', check: 'gcm-tag-length', severity: 'requires-testing', sinceMajor: 23,
    message: 'AES-GCM decryption with an authentication tag shorter than 16 bytes and no explicit authTagLength is runtime-deprecated since Node 23 and reached End-of-Life in Node 26 (DEP0182). Pass { authTagLength: N } to createDecipheriv with the tag length your message format uses. Do not change the tag length without the counterparty.',
    source: DEP('0182'), confidence: 'REVIEW', limitations: [PER_FILE, NO_DEPS, 'The tag length is rarely visible statically, so this reports every GCM decipher without authTagLength for a human to check.'] },
  { id: 'NX-R040', module: 'crypto', members: ['privateDecrypt'], shape: 'call', check: 'pkcs1-padding', severity: 'requires-testing', sinceMajor: 18,
    message: 'crypto.privateDecrypt with RSA_PKCS1_PADDING is disabled unless the OpenSSL build supports implicit rejection (security fix backported to 18.19.1, 20.11.1 and 21.6.2; the crypto docs History). The default padding (OAEP) is not affected. Move to OAEP with the counterparty; do not work around it without security sign-off.',
    source: 'https://nodejs.org/api/crypto.html#cryptoprivatedecryptprivatekey-buffer', confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Whether the OpenSSL bundled in a given Node line supports implicit rejection was not confirmed; test on the exact target build.', 'Only an object literal first argument that names RSA_PKCS1_PADDING in its padding property is reported.'] },
  { id: 'NX-R042', module: 'tls', members: ['connect', 'createServer', 'createSecureContext'], extra: [{ module: 'https', members: ['createServer', 'request', 'get', 'Agent'] }, { module: 'http2', members: ['createSecureServer', 'connect'] }], shape: 'call', check: 'tls-options', severity: 'requires-testing', sinceMajor: 17,
    message: 'TLS options that interact with the OpenSSL 3 and 3.5 changes were found (minVersion TLSv1 or TLSv1.1, ciphers with SECLEVEL, minDHSize, dhparam, secureOptions). Node 24 bundles OpenSSL 3.5 at security level 2; the OpenSSL minor line can also change inside one Node major. Test TLS handshakes against every peer on the exact target build.',
    source: 'https://nodejs.org/en/blog/migrations/v22-to-v24', confidence: 'REVIEW', limitations: [PER_FILE, NO_DEPS, 'Only keys written directly in an object literal argument are examined.'] },
  { id: 'NX-R048', module: 'module', members: ['register'], shape: 'call', check: 'any-call', severity: 'recommended', sinceMajor: 24,
    message: 'module.register() (DEP0205) is deprecated: documentation-only in Node 24, runtime-deprecated in Node 26. ESM customization hooks also run on a dedicated thread since Node 20, so loaders need a retest. Plan the move to module.registerHooks where it fits.',
    source: DEP('0205'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'The loader module itself (globalPreload) is not analysed.', 'module.registerHooks as the replacement is not confirmed to be equivalent.'] },
];

/**
 * Rules whose detector is custom AST code (src/detect/extra.ts), a text scan of configuration (src/detect/config-rules.ts)
 * or both. They are listed here so the plan, report, docs and tests see one table of rule metadata.
 */
export const CUSTOM_RULES: DetectRule[] = [
  { id: 'NX-R017', module: 'fs', members: [], severity: 'must-fix', sinceMajor: 24,
    message: 'Dirent.path (DEP0178) was removed in Node 24: it reads as undefined, so file paths silently go wrong. Use dirent.parentPath. Reported for values that come from readdir with withFileTypes: true or from opendir in the same file.',
    source: DEP('0178'), confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'The receiver is followed only through a variable, for-of loop or array callback in the same file; a dirent passed in from another file is not seen.', 'A plain read of a proven Dirent is rewritten to parentPath. An existence probe (the condition of ?:, or a comparison with null or undefined) is not rewritten: that fallback treats a missing .path as "rebuild the path".'] },
  { id: 'NX-R019', module: 'zlib', members: [], severity: 'must-fix', sinceMajor: 23,
    message: 'zlib.bytesRead (DEP0108) was removed in Node 23. Use the stream bytesWritten property for zlib streams. net.Socket.bytesRead is unrelated and is not reported.',
    source: DEP('0108'), confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Reported only where the receiver is a variable assigned from zlib.create* or new zlib.* in the same file.'] },
  { id: 'NX-R025', module: 'process', members: [], severity: 'must-fix', sinceMajor: 19,
    message: 'process.config is read-only since Node 19 (DEP0150, End-of-Life). Assigning to process.config or one of its properties no longer works. Remove the assignment.',
    source: DEP('0150'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Assignment to a property of process.config is reported at REVIEW (deep immutability was not confirmed on an official page); reading is fine.'] },
  { id: 'NX-R027', module: '_stream_readable', members: [], severity: 'recommended', sinceMajor: 24,
    message: 'The internal modules _stream_wrap, _stream_readable, _stream_writable, _stream_duplex, _stream_transform and _stream_passthrough (DEP0193) are runtime-deprecated since Node 24.2 and removed in Node 26; _tls_common and _tls_wrap (DEP0192) are runtime-deprecated; the _http_* modules are documentation-only (DEP0199). Use the public stream, tls and http modules.',
    source: DEP('0193'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'A bare specifier without the node: prefix is reported at REVIEW because an npm package could have that name.'] },
  { id: 'NX-R028', module: 'punycode', members: [], severity: 'recommended', sinceMajor: 21,
    message: 'The built-in punycode module (DEP0040) is deprecated: runtime warning since Node 21 and an application deprecation since 22.14 and 23.7. Switch to the userland Punycode.js package (add it to package.json) or to the URL class where it fits.',
    source: DEP('0040'), confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'The bare name punycode also resolves to an npm package of that name; a bare specifier is reported at REVIEW, node:punycode at SAFE.'] },
  { id: 'NX-R034', module: 'process', members: [], severity: 'requires-testing', sinceMajor: 15,
    message: "Since Node 15 an unhandled promise rejection throws by default (it only warned before). This site can create a rejection nobody handles: a .then() with no rejection handler whose result is dropped, an async executor passed to new Promise, or an async event listener; or a start script sets --unhandled-rejections. Add a catch, or a process-level 'unhandledRejection' handler, and test.",
    source: 'https://nodejs.org/en/blog/release/v15.0.0', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Whether the value is a promise is not known: .then() on a custom thenable is possible.', 'An async listener is reported at UNPROVEN (it may handle its own errors).', 'The absence of a process-level handler is not reported: that needs a whole-project view.'] },
  { id: 'NX-R041', module: 'process', members: [], severity: 'requires-testing', sinceMajor: 18,
    message: 'A string that equals a Node error code that was removed or renamed is compared with an error code: ERR_INVALID_CALLBACK (removed in 18, use ERR_INVALID_ARG_TYPE), ERR_TLS_PSK_SET_IDENTIY_HINT_FAILED (the typo in the name was fixed in 23), ERR_CRYPTO_SCRYPT_INVALID_PARAMETER (removed in 23), ERR_REQUIRE_ESM (no longer thrown for synchronous ES modules in 22.12 and 20.19). The comparison never matches or never fires as before.',
    source: 'https://nodejs.org/en/blog/release/v18.0.0', confidence: 'SAFE', limitations: [PER_FILE, NO_DEPS, 'Only a string literal compared with a .code property or used in a switch on one is reported.', 'ERR_REQUIRE_ESM handling needs a human decision (the fallback may now be dead code, or still needed on older Node).'] },
  { id: 'NX-R043', module: 'stream', members: [], severity: 'must-fix', sinceMajor: 18,
    message: 'Stream implementation methods (_read, _write, _writev, _final, _destroy, _construct, _transform) declared async were affected by the removal of thenable support in Node 18 (DEP0157, End-of-Life): the stream no longer waits for the returned promise. Use the callback form.',
    source: DEP('0157'), confidence: 'REVIEW', limitations: [PER_FILE, NO_DEPS, 'Reported for a class that extends Readable, Writable, Duplex, Transform or PassThrough from node:stream in the same file. A non-async method that returns a promise is not seen.'] },
  { id: 'NX-R044', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 19,
    message: 'A Node.js command-line flag that was removed or renamed was found in a script or configuration file.',
    source: 'https://nodejs.org/en/blog/release/v23.0.0', confidence: 'SAFE',
    limitations: ['Plain text search for the flag in package.json, Dockerfile, CI YAML, systemd units, PM2 files and shell scripts. A flag assembled from variables is not seen.', 'What Node does at start-up when it meets a removed flag was not confirmed on an official page.', '.env files are never read.'] },
  { id: 'NX-R045', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 17,
    message: 'An OpenSSL or TLS command-line flag that interacts with OpenSSL 3.5 (security level 2) was found in a script or configuration file.',
    source: 'https://nodejs.org/en/blog/release/v17.0.0', confidence: 'SAFE',
    limitations: ['Plain text search; --openssl-legacy-provider works only when the Node build can load the legacy provider (to be tested in the exact container image).', '.env files are never read.'] },
  { id: 'NX-R046', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 17,
    message: 'package.json exports or imports use a form that Node removed or deprecated at runtime.',
    source: DEP('0148'), confidence: 'SAFE', limitations: ['Only the package.json files in the scanned directory are read.', 'A main field that points to a missing file is reported only when index.js exists next to it (DEP0128).'] },
  { id: 'NX-R047', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 18,
    message: 'The base image or CI runner may not be able to run the target Node.js release.',
    source: 'https://github.com/nodejs/node/blob/v24.x/BUILDING.md', confidence: 'SAFE',
    limitations: ['Dockerfile FROM lines are matched by image name; digests and private mirrors of the same image are not resolved.', 'CI matrices are read as text; a matrix built from variables is not seen.', 'A Kubernetes or Helm Node image pin is read by scan. Terraform is not read.'] },
  { id: 'NX-R061', module: 'domain', members: [], severity: 'recommended', sinceMajor: 14,
    message: 'The domain module (DEP0032) is a documentation-only deprecation. The deprecations page says it should not be used. It still loads. Detect only: there is no safe automatic replacement.',
    source: DEP('0032'), confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'A bare specifier domain is REVIEW, because an npm package could have that name. node:domain is SAFE.', 'Detect only.'] },
  { id: 'NX-R062', module: 'module', members: ['parent'], severity: 'recommended', sinceMajor: 14,
    message: 'module.parent (DEP0144) is a documentation-only deprecation. It does not describe the module graph once ES modules are involved. An entry-point check should compare require.main with module. Detect only: the two shapes are not the same.',
    source: DEP('0144'), confidence: 'SAFE',
    limitations: [PER_FILE, NO_DEPS, 'Reported for the free CommonJS module binding, and for a binding of the module built-in. A .parent property on any other object is not reported.', 'Detect only.'] },
  { id: 'NX-R063', module: 'process', members: [], severity: 'requires-testing', sinceMajor: 14,
    message: 'Error.captureStackTrace and Error.prepareStackTrace use the V8 stack trace API. The Node errors page says stack traces depend on that API, and that captureStackTrace creates a .stack string for the call site. The text of a stack and the call-site objects are not a stable interface. Detect only: do not rewrite.',
    source: 'https://nodejs.org/api/errors.html#errorcapturestacktracetargetobject-constructoropt', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Reported only for the global Error. A local binding named Error is not reported.', 'Parsing of error.stack text that does not call these two APIs is not reported.', 'Detect only. The errors page that was read names captureStackTrace and says stack traces depend on the V8 stack trace API. It does not name prepareStackTrace.'] },
  { id: 'NX-R064', module: 'module', members: [], severity: 'recommended', sinceMajor: 14,
    message: 'CommonJS-only JSON require() or __dirname/__filename usage: works in CommonJS on Node 24, but blocks conversion to ES modules (import.meta.dirname / import.meta.filename and import ... with { type: "json" } are needed in ESM). Detect only.',
    source: 'https://nodejs.org/api/esm.html#no-__filename-or-__dirname', confidence: 'REVIEW',
    limitations: [PER_FILE, 'Reported for static require("*.json") and undeclared __dirname/__filename identifiers. Fine while the file remains CommonJS.'] },
  { id: 'NX-R065', module: 'http', members: [], severity: 'requires-testing', sinceMajor: 19,
    message: 'A supertest request(app) agent is stored in a variable and reused across requests. Under Node 19+ keep-alive defaults, concurrent requests against an ephemeral supertest server can fail with ECONNRESET. Pass request(app) per request or bind one listening server in tests. Detect only.',
    source: 'https://nodejs.org/api/http.html', confidence: 'UNPROVEN',
    limitations: [PER_FILE, NO_DEPS, 'Reported when a variable is initialised from a supertest import/require call; whether concurrent requests share it is not proven statically.'] },
];

export const IMPORT_ASSERT_RULE = {
  id: 'NX-R010', severity: 'must-fix' as Severity, sinceMajor: 22,
  message: 'Import assertions (assert { type: ... }) were removed in Node 22. Use the with keyword (import attributes).',
  source: 'https://nodejs.org/en/blog/migrations/v20-to-v22',
  confidence: 'SAFE' as Confidence, limitations: ['Syntactic check; a bundler-specific use of the keyword is not distinguished.'],
};

export const OUTGOING_HEADERS_RULE = {
  id: 'NX-R011', severity: 'verify' as Severity, sinceMajor: 24,
  message: 'A property named _headers or _headerNames was found. OutgoingMessage._headers and _headerNames (DEP0066) were removed in Node 24; use getHeaders() / setHeader() / removeHeader() and getHeaderNames() or getRawHeaderNames() (the deprecations page lists both). This may be an unrelated property, so confirm the object type. Detect only: reads and writes of these properties need different fixes.',
  source: 'https://nodejs.org/api/deprecations.html#DEP0066',
  confidence: 'UNPROVEN' as Confidence,
  limitations: ['Matches the property name only. The receiver type is unknown without cross-file types, so every hit is UNPROVEN.'],
};

/** One rule by id, from the member/call table or the custom and configuration rules. */
export const ruleById = (id: string): DetectRule | undefined => [...RULES, ...CUSTOM_RULES, ...T38_RULES].find((x) => x.id === id);

export interface RuleMeta { id: string; severity: Severity; sinceMajor: number; message: string; source: string; confidence: Confidence; limitations: string[] }

/** Every rule with the metadata the plan, report and docs need. */
export const ALL_RULES: RuleMeta[] = [...RULES, ...CUSTOM_RULES, ...T38_RULES, IMPORT_ASSERT_RULE, OUTGOING_HEADERS_RULE]
  .map(({ id, severity, sinceMajor, message, source, confidence, limitations }) => ({ id, severity, sinceMajor, message, source, confidence, limitations }))
  .sort((a, b) => a.id.localeCompare(b.id));
