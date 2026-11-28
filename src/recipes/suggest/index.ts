import { analyseBufferCtorTyped } from './buffer-ctor-typed.js';
import { analyseCreateCipherEvpHelper } from './createcipher-evp-helper.js';
import { analyseDnsResultOrder } from './dns-result-order.js';
import { analyseEventsListenerCount } from './events-listenercount.js';
import { analyseFsRmdirRecursive } from './fs-rmdir-recursive.js';
import { analyseHttpOutgoingHeaders } from './http-outgoing-headers.js';
import { analyseLegacyProviderFlag, LEGACY_FLAG_GLOBS } from './legacy-provider-flag.js';
import { analyseNodeProtocolPrefix } from './node-protocol-prefix.js';
import { analyseProcessAssert } from './process-assert.js';
import { analyseTypesNodeBump } from './types-node-bump.js';
import { analyseUrlParseWhatwg } from './url-parse-whatwg.js';
import { analyseUtilIsError } from './util-is-error.js';
import type { CodeSuggestion, ConfigSuggestion, Suggestion } from './types.js';

export type { CodeSuggestion, ConfigSuggestion, Suggestion, SuggestContext, SuggestMeta } from './types.js';

/**
 * The 12 REVIEW-suggest catalogue items (T37). `nexus suggest` runs these; `nexus run` never does (they are not recipes and are not in the recipe registry).
 * Every proposal is a REVIEW site with `edits: []`; the proposal inside it is applied only by `nexus suggest --accept <site-id>`.
 */
export const SUGGESTIONS: Suggestion[] = [
  {
    id: 'nexus.suggest.createcipher-evp-helper', kind: 'code', risk: 'high', bankingSensitive: true, affects: [14, 16, 18, 20], dep: 'DEP0106', applicable: true,
    description: 'crypto.createCipher/createDecipher(alg, password) -> createCipheriv/createDecipheriv with a generated MD5 EVP_BytesToKey helper, so data already encrypted stays readable. Removed in Node 22. Compatibility is preserved, security is not improved.',
    why: 'REJECTED R07: a new KDF or random IV cannot decrypt data already at rest; the helper keeps the weak MD5 derivation, so it is a human decision about re-encryption.',
    analyse: analyseCreateCipherEvpHelper,
  },
  {
    id: 'nexus.suggest.dns-result-order', kind: 'code', risk: 'medium', bankingSensitive: false, affects: [14, 16], applicable: false,
    description: 'Code connects to a localhost literal with no address-family or result-order option: proposes NODE_OPTIONS=--dns-result-order=ipv4first (advice only).',
    why: 'REJECTED R17: replacing localhost with 127.0.0.1 breaks TLS names and allow-lists; changing the order is process-wide, so it is a decision.',
    analyse: analyseDnsResultOrder,
  },
  {
    id: 'nexus.suggest.types-node-bump', kind: 'config', files: ['**/package.json'], risk: 'medium', bankingSensitive: false, affects: [14, 16, 18, 20, 22], applicable: false,
    description: '@types/node below the target major in package.json: prints the exact npm command and a compile-check hint. Edits nothing.',
    why: 'REJECTED R15: editing a dependency spec desynchronises package-lock.json and npm ci fails; dependency specs and lockfiles are never edited.',
    analyse: analyseTypesNodeBump,
  },
  {
    id: 'nexus.suggest.legacy-provider-flag', kind: 'config', files: LEGACY_FLAG_GLOBS, risk: 'medium', bankingSensitive: true, affects: [16, 18, 20, 22], applicable: false,
    description: '--openssl-legacy-provider, --tls-min-v1.0 and --tls-min-v1.1 in scripts, Dockerfiles and CI files: keep until the algorithm is fixed, then remove by hand (advice only).',
    why: 'REJECTED R12: removing re-exposes ERR_OSSL_EVP_UNSUPPORTED, adding re-enables legacy ciphers; banking policy decides.',
    analyse: analyseLegacyProviderFlag,
  },
  {
    id: 'nexus.suggest.buffer-ctor-typed', kind: 'code', risk: 'medium', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0005', applicable: true,
    description: 'new Buffer(x) with a TypeScript-proven argument type of exactly number (Buffer.alloc) or exactly string (Buffer.from). TypeScript files only.',
    why: 'REJECTED R09: types are unsound at JSON and HTTP boundaries; a number-typed field can arrive as a string and Buffer.alloc then throws.',
    analyse: analyseBufferCtorTyped,
  },
  {
    id: 'nexus.suggest.url-parse-whatwg', kind: 'code', risk: 'medium', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0169', applicable: true,
    description: "url.parse('<absolute http(s) literal>') -> new URL(...) when every use of the result is hostname, protocol or a dot-segment-free pathname.",
    why: 'REJECTED R06: new URL throws on a relative input such as req.url, and search/hash/port/auth/query/path differ; only the provable subset is proposed.',
    analyse: analyseUrlParseWhatwg,
  },
  {
    id: 'nexus.suggest.http-outgoing-headers', kind: 'code', risk: 'medium', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0066', applicable: true,
    description: 'res._headers -> res.getHeaders() (and Object.keys(res._headerNames) -> res.getHeaderNames()) for a proven http response, read sites only. Removed in Node 24.',
    why: 'REJECTED R22: write sites bypassed validation and casing; the receiver must be proven an http response.',
    analyse: analyseHttpOutgoingHeaders,
  },
  {
    id: 'nexus.suggest.process-assert', kind: 'code', risk: 'low', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0100', applicable: true,
    description: "process.assert(x, msg) -> assert(x, msg) with an import of node:assert; only with an explicit message. Removed in Node 23.",
    why: 'REJECTED R20: without a message the default message differs; the change also inserts an import.',
    analyse: analyseProcessAssert,
  },
  {
    id: 'nexus.suggest.util-is-error', kind: 'code', risk: 'low', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0048', applicable: true,
    description: 'util.isError(x) -> x instanceof Error (a human chooses: not identical across realms). Removed in Node 23.',
    why: 'REJECTED R04: instanceof Error and Error.isError are both not equivalent to the old [object Error] tag test.',
    analyse: analyseUtilIsError,
  },
  {
    id: 'nexus.suggest.fs-rmdir-recursive', kind: 'code', risk: 'medium', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0147', applicable: true,
    description: 'fs.rmdir(p, { recursive: true }) -> fs.rm(p, { recursive: true }) after a human confirms the path is always a directory. Never adds force.',
    why: 'REJECTED R08: rm with force swallows ENOENT and rm deletes a file where rmdir threw ENOTDIR.',
    analyse: analyseFsRmdirRecursive,
  },
  {
    id: 'nexus.suggest.node-protocol-prefix', kind: 'code', risk: 'low', bankingSensitive: false, affects: [14, 16, 18, 20, 22], applicable: true,
    description: "require('fs') / import from 'fs' -> the node:fs specifier. Opt-in only (nexus.config.yaml style.nodeProtocol: true or --node-protocol); off by default.",
    why: 'REJECTED R16: pure style; module-mocking tools keyed by the bare name may stop matching.',
    analyse: analyseNodeProtocolPrefix,
  },
  {
    id: 'nexus.suggest.events-listenercount', kind: 'code', risk: 'low', bankingSensitive: false, affects: [14, 16, 18, 20, 22], dep: 'DEP0033', applicable: false, noop: true,
    description: 'Explicit no-op: events.listenerCount(emitter, type) is NOT suggested because Node revoked the deprecation (v24.14.0, v25.4.0).',
    why: 'REJECTED R21: rewriting a withdrawn deprecation is pure churn.',
    analyse: analyseEventsListenerCount,
  },
] as Array<CodeSuggestion | ConfigSuggestion>;

export const SUGGESTION_IDS: string[] = SUGGESTIONS.map((s) => s.id);

export function getSuggestion(id: string): Suggestion {
  const s = SUGGESTIONS.find((x) => x.id === id);
  if (!s) throw new Error(`Unknown suggestion: ${id}`);
  return s;
}

/** Metadata only (no analyser), for listings and docs. */
export function suggestionCatalogue(): Array<Omit<Suggestion, 'analyse'>> {
  return SUGGESTIONS.map(({ analyse: _analyse, ...meta }) => meta);
}
