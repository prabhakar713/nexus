# Knowledge-base id map

Built on 2026-11-28 when the proposals in `research/kb-proposals` were merged (task T26). The knowledge base had KB-001 to KB-035. The proposals were numbered KB-032 to KB-100 in the research, so they were renumbered by adding 4: proposed `KB-n` is now `KB-(n+4)`, giving KB-036 to KB-104. KB-001 to KB-035 keep their ids. A reference to an old id inside a proposal text was translated the same way, and a proposed rule id was translated with the table below.

## Entries

| Proposed id | KB id | Title | Detect rules (proposed => NEXUS) |
|---|---|---|---|
| KB-032 | KB-036 | Alpine/musl: Node 14 to 24 treat musl as experimental/unofficial; Node 26 lists musl as Tier 2 | NX-R047=>NX-R047 |
| KB-033 | KB-037 | Removed in Node 15: net.Server.connections property and the node debug command | none |
| KB-034 | KB-038 | util.inspect and console.log truncate strings longer than 10000 characters (maxStringLength default) | none |
| KB-035 | KB-039 | Streams, net and http semantics changed in Node 15 (autoDestroy sockets, write() throws on unknown encoding, finish/prefinish timing, error on aborted request, fs streams re-implemented) | none |
| KB-036 | KB-040 | WHATWG URL parser aligned with the spec in Node 15 (file URL path normalization, host code point checks, gopher no longer special) | none |
| KB-037 | KB-041 | Web-platform globals appear per major and can collide with polyfills (AbortController/EventTarget 15, atob/btoa/performance 16, structuredClone/DOMException 17, fetch/FormData/Headers/Request/Response/Blob/BroadcastChannel/web streams 18, CustomEvent/WebCrypto 19, File 20, navigator 21, WebSocket 22, CloseEvent 23, URLPattern 24, ErrorEvent 25) | none |
| KB-038 | KB-042 | V8 engine version per Node major (language features and stack/error text change): 15 V8 8.6, 16 V8 9.0, 17 V8 9.5, 18 V8 10.1, 19 V8 10.7, 20 V8 11.3, 24 V8 13.6, 25 V8 14.1, 26 V8 14.6 | none |
| KB-039 | KB-043 | process.binding() is runtime-deprecated for six internal bindings from Node 16 (http_parser, url, crypto, signal_wrap, v8, async_wrap) and util returns only type checkers | NX-R013=>NX-R013 |
| KB-040 | KB-044 | module.createRequireFromPath() removed in Node 16 | NX-R032=>NX-R021 |
| KB-041 | KB-045 | fs.rmdir recursive: permissive behaviour removed in Node 16 (error on missing path) and the option is runtime-deprecated | NX-R014=>NX-R014 |
| KB-042 | KB-046 | Node 16 behaviour changes in http.Agent, fs validation, EventTarget, readline, perf_hooks and error aggregation | none |
| KB-043 | KB-047 | Node 16 toolchain floor for native addons and source builds: Python 3 only, GCC 8.3+, Apple Silicon binaries | NX-R046=>none |
| KB-044 | KB-048 | package.json "exports"/"imports" folder mappings with trailing "/" removed in Node 17 (runtime-deprecated in 16) | NX-R045=>NX-R046 |
| KB-045 | KB-049 | dns.lookup returns addresses in resolver order (verbatim=true) from Node 17 | NX-R017=>NX-R033 |
| KB-046 | KB-050 | Stream error and close semantics tightened in Node 17 (no data after error/close, finished errors on errored streams, premature close throws in async iteration) | none |
| KB-047 | KB-051 | Fatal exception output now prints the Node.js version (Node 17) | none |
| KB-048 | KB-052 | OpenSSL 3.0: legacy algorithms need the legacy provider; ERR_OSSL_EVP_UNSUPPORTED; --openssl-legacy-provider exists from 16.17 and 17 | NX-R019=>NX-R035+NX-R045 |
| KB-049 | KB-053 | Native addon toolchain requirements rise with each major (C++17 at 17, C++20 on Windows at 22, C++20 at 23+; node-gyp 10+ for Python 3.12+) | NX-R046=>none |
| KB-050 | KB-054 | dns.lookup option type coercion removed in Node 18 (DEP0153) | NX-R016=>NX-R032 |
| KB-051 | KB-055 | HTTP server timeouts enabled by default from Node 18 (headersTimeout 60 s, requestTimeout 300 s; 408 and connection close) | NX-R020=>none |
| KB-052 | KB-056 | HTTP: TCP_NODELAY is enabled by default from Node 18 | none |
| KB-053 | KB-057 | Official Linux binaries need glibc 2.28+ from Node 18 (RHEL 8 build host); macOS 10.15+ | NX-R047=>NX-R047 |
| KB-054 | KB-058 | Removed in Node 18: tls.parseCertString (DEP0076), stream thenable support (DEP0157), ERR_INVALID_CALLBACK (DEP0159) | NX-R031=>NX-R020 NX-R026=>NX-R043 NX-R048=>NX-R041 |
| KB-055 | KB-059 | v8.serialize() wire format changed in Node 18 (V8 10.1): earlier Node versions cannot deserialize it | NX-R052=>NX-R038 |
| KB-056 | KB-060 | Node 18 behaviour changes: crypto checkHost/checkEmail defaults, fs.write string coercion deprecation, child_process argument validation, process.env defineProperty limits, readline, URL IPv6 NULL, writeHeapSnapshot errors | none |
| KB-057 | KB-061 | crypto.privateDecrypt() with RSA_PKCS1_PADDING is disabled (security fix backported to 18.19.1, 20.11.1, 21.6.2) | NX-R025=>NX-R040 |
| KB-058 | KB-062 | ICU 72 in Node 18.13.0 changed time formatting (U+202F narrow no-break space); reverted in 18.15.0 | NX-R054=>none |
| KB-059 | KB-063 | npm engine ranges by version: npm 9 ^14.17 \|\| ^16.13 \|\| >=18; npm 10 ^18.17 \|\| >=20.5; npm 11 ^20.17 \|\| >=22.9 (Node 18 cannot run npm 11) | none |
| KB-060 | KB-064 | process.config is read-only from Node 19 (DEP0150) | NX-R034=>NX-R025 |
| KB-061 | KB-065 | fs.write/writeFile no longer coerce non-string, non-buffer data to strings (DEP0162, Node 19) | NX-R051=>none |
| KB-062 | KB-066 | Removed CLI flags and features across majors: --experimental-specifier-resolution (19), --no-experimental-fetch / --no-experimental-global-customevent / --no-experimental-global-webcrypto / --trace-atomics-wait (23), --experimental-permission renamed --permission (24), --experimental-transform-types (26); DTrace/SystemTap/ETW (19) | NX-R044=>NX-R044 |
| KB-063 | KB-067 | Global http/https agents use keep-alive from Node 19 and server.close() closes idle connections (refinement of KB-001/KB-002) | NX-R020=>none |
| KB-064 | KB-068 | Node 19 behaviour changes: fs read-param typechecks hardened, path.format dot handling, readline question removed from InterfaceConstructor, stream callbacks receive null (not undefined), WebCrypto and CustomEvent globals | none |
| KB-065 | KB-069 | net: autoSelectFamily (Happy Eyeballs) is on by default from Node 20 | NX-R017=>NX-R033 |
| KB-066 | KB-070 | http.Server answers HTTP/1.1 requests without a Host header with 400 by default from Node 20 (requireHostHeader) | none |
| KB-067 | KB-071 | HTTP connection handling changes in Node 20: connection closed after a body with no declared length, HTTP/1.1 connections kept alive when the Connection header is removed, http.Server options array throws | NX-R020=>none |
| KB-068 | KB-072 | Node 20 crypto removals and strictness: crypto.DEFAULT_ENCODING (DEP0091), ALPN_ENABLED and obsolete SSL_OP_* constants removed; WebCrypto arguments coerced and validated per WebIDL; RSA-PSS keygen option names runtime-deprecated | NX-R033=>NX-R024 |
| KB-069 | KB-073 | process.exit(code) / process.exitCode no longer coerce non-integer values from Node 20 (DEP0164) | NX-R050=>NX-R037 |
| KB-070 | KB-074 | ESM customization hooks (--experimental-loader) run on a dedicated thread from Node 20; globalPreload removed in 21 | NX-R022=>NX-R048+NX-R044 |
| KB-071 | KB-075 | URL parsing switched to Ada 2.0 in Node 20 (no ICU needed for hostname parsing) | NX-R003=>NX-R003 |
| KB-072 | KB-076 | npm 9 ships with Node 20: lockfile v3 default, install-links default, engine range ^14.17 \|\| ^16.13 \|\| >=18 | none |
| KB-073 | KB-077 | Other Node 20 changes: WASI version option required, permission model (experimental), Windows/Node build floors | none |
| KB-074 | KB-078 | Node 21 changes that survive into 22/24: punycode runtime deprecation (DEP0040), util.promisify on promise-returning functions (DEP0174), globalPreload removed | NX-R021=>none NX-R023=>NX-R028 |
| KB-075 | KB-079 | Node 21 behaviour changes: chunked response framing when corking, ESM/CJS error codes harmonised, tls minDHSize validated as a number, structured clone errors, URL objects not cloneable | NX-R048=>NX-R041 NX-R024=>NX-R042+NX-R045 |
| KB-076 | KB-080 | Default highWaterMark for byte streams rose from 16 KiB to 64 KiB in Node 22 | none |
| KB-077 | KB-081 | require() of synchronous ES modules works without a flag from 22.12.0 and 20.19.0 (default in 23.0.0); ERR_REQUIRE_ESM no longer thrown for them | NX-R022=>NX-R048+NX-R044 |
| KB-078 | KB-082 | Module syntax detection on by default from 22.7.0 and 20.19.0: ambiguous .js files run as CommonJS first, then as ESM | none |
| KB-079 | KB-083 | Runtime deprecations in 22: new crypto.Hash()/new crypto.Hmac() (DEP0179/DEP0181), new fs.Stats() (DEP0180), util.isArray (DEP0044), util._extend (DEP0060) | NX-R041=>NX-R030 NX-R007=>NX-R007 NX-R009=>NX-R009 |
| KB-080 | KB-084 | Node 22 behaviour changes: console.assert() treats non-strings as separate arguments, http writeHead keeps raw duplicate headers after setHeader, fs.Stats dates are lazy, Maglev JIT enabled, WebSocket global | NX-R053=>none |
| KB-081 | KB-085 | OpenSSL minor line differs by release within a major: 22.x moves from 3.0.x to 3.5.x at 22.20.0 with security level pinned to 1; in 24.x the first changelog entry upgrading to 3.5 is 24.5.0 | NX-R024=>NX-R042+NX-R045 |
| KB-082 | KB-086 | Removed in Node 23: util.isBoolean, isBuffer, isDate, isError, isFunction, isNull, isNullOrUndefined, isNumber, isObject, isPrimitive, isRegExp, isString, isSymbol, isUndefined (DEP0045..DEP0058) | NX-R029=>NX-R016 |
| KB-083 | KB-087 | util.log() removed in Node 23 (DEP0059) | NX-R029=>NX-R016 |
| KB-084 | KB-088 | zlib.bytesRead removed in Node 23 (DEP0108) | NX-R038=>NX-R019 |
| KB-085 | KB-089 | No prebuilt 32-bit Windows binaries from Node 23 | NX-R047=>NX-R047 |
| KB-086 | KB-090 | Node 23 behaviour changes: path fixes, Buffer write beyond bounds throws, net listen host validation, TLS PSK error code typo fixed, scrypt error code removed, esm "module.exports" on CJS wrappers, pipeline closed streams, timers warn on negative/NaN delay | NX-R048=>NX-R041 |
| KB-087 | KB-091 | AES-GCM decipher with an auth tag shorter than 16 bytes and no authTagLength is runtime-deprecated in 23 and throws from Node 26 (DEP0182) | NX-R039=>NX-R039 |
| KB-088 | KB-092 | crypto.fips is runtime-deprecated from Node 23 (DEP0093); use crypto.getFips()/setFips() | NX-R040=>NX-R029 |
| KB-089 | KB-093 | HTTP/2 priority signaling removed: DEP0194 End-of-Life in 24.2.0 and 22.23.0 | NX-R043=>none |
| KB-090 | KB-094 | Six process.binding() bindings are no longer exposed in Node 24 (async_wrap, crypto, http_parser, signal_wrap, url, v8) | NX-R013=>NX-R013 |
| KB-091 | KB-095 | child_process spawn/execFile with an args array and shell option is runtime-deprecated in Node 24 (DEP0190) | NX-R018=>NX-R015 |
| KB-092 | KB-096 | Removed in Node 24: timers.enroll, timers.unenroll, timers.active, timers._unrefActive (DEP0095, DEP0096, DEP0126, DEP0127) | NX-R028=>NX-R022 |
| KB-093 | KB-097 | Removed in Node 24: net._setSimultaneousAccepts (DEP0121), tls Server.prototype.setOptions (DEP0122) | NX-R030=>NX-R023 |
| KB-094 | KB-098 | Node 24 runtime deprecations: zlib and repl classes called without new (DEP0184, DEP0185), fs.existsSync with invalid argument types (DEP0187) | NX-R042=>NX-R031 NX-R055=>none |
| KB-095 | KB-099 | Node 24 behaviour changes: http2 session tracking and graceful close, readline validation, buffer length range, stream write errors forwarded, test runner awaits subtests, explicit resource management and Float16Array enabled | none |
| KB-096 | KB-100 | Node 24 platform floor: no prebuilt 32-bit Linux armv7, macOS 13.5+, ClangCL required to build Node on Windows | NX-R047=>NX-R047 |
| KB-097 | KB-101 | Node 25 removals (End-of-Life): fs.rmdir recursive, fs.F_OK/R_OK/W_OK/X_OK, SlowBuffer, assert.CallTracker, assert.fail with multiple arguments, process multipleResolves, dns.lookup falsy host, worker.terminate(callback), TLS servername IP, FileHandle close on GC, dgram private APIs, ChildProcess._channel, legacy url bad port | NX-R014=>NX-R014 NX-R035=>NX-R026 NX-R005=>NX-R005 NX-R004=>NX-R004 |
| KB-098 | KB-102 | Node 26 removals and runtime deprecations: DEP0182 GCM short tags throw, _stream_* modules removed, --experimental-transform-types removed; module.register() and CryptoKey-to-crypto APIs runtime-deprecated | NX-R039=>NX-R039 NX-R027=>NX-R027 NX-R022=>NX-R048+NX-R044 NX-R044=>NX-R044 |
| KB-099 | KB-103 | Node 26 behaviour: Temporal and Undici 8 (KB-030), readable streams read one buffer at a time, HTTP upgrades with bodies, localStorage without a file; Python 3.9 and older GCC dropped for builds | none |
| KB-100 | KB-104 | Buffer() and new Buffer() remain deprecated (DEP0005, Application type): warnings only for non-node_modules code unless --pending-deprecation | NX-R012=>NX-R012 |

## Detect rule ids

The research numbered its proposed rules NX-R012 to NX-R055 and did not know that NX-R012 to NX-R015 were already taken by T21. The proposed ids were therefore mapped to NEXUS ids. A rule that could not be adopted has no NEXUS id.

| Proposed rule | NEXUS rule | Status |
|---|---|---|
| NX-R003 | NX-R003 | adopted |
| NX-R004 | NX-R004 | adopted |
| NX-R005 | NX-R005 | adopted |
| NX-R007 | NX-R007 | adopted |
| NX-R008 | NX-R008 | adopted |
| NX-R009 | NX-R009 | adopted |
| NX-R012 | NX-R012 | adopted |
| NX-R013 | NX-R013 | adopted |
| NX-R014 | NX-R014 | adopted |
| NX-R018 | NX-R015 | NX-R015 (already implemented in T21) |
| NX-R015 | NX-R034 | adopted |
| NX-R016 | NX-R032 | adopted |
| NX-R017 | NX-R033 | adopted |
| NX-R019 | NX-R035, NX-R045 | adopted |
| NX-R020 | none | not adopted: HTTP server and client timeout and keep-alive inventory: it needs framework knowledge (Express, Fastify, Koa) and would report almost every service. Kept as a knowledge-base entry (KB-055, KB-067). |
| NX-R021 | none | not adopted: util.promisify misuse (DEP0174): needs the type of the argument; every hit would be REVIEW noise. Kept in KB-078. |
| NX-R022 | NX-R048, NX-R044 | adopted |
| NX-R023 | NX-R028 | adopted |
| NX-R024 | NX-R042, NX-R045 | adopted |
| NX-R025 | NX-R040 | adopted |
| NX-R026 | NX-R043 | adopted |
| NX-R027 | NX-R027 | adopted |
| NX-R028 | NX-R022 | adopted |
| NX-R029 | NX-R016 | adopted |
| NX-R030 | NX-R023 | adopted |
| NX-R031 | NX-R020 | adopted |
| NX-R032 | NX-R021 | adopted |
| NX-R033 | NX-R024 | adopted |
| NX-R034 | NX-R025 | adopted |
| NX-R035 | NX-R026 | adopted |
| NX-R036 | NX-R018 | adopted |
| NX-R037 | NX-R017 | adopted |
| NX-R038 | NX-R019 | adopted |
| NX-R039 | NX-R039 | adopted |
| NX-R040 | NX-R029 | adopted |
| NX-R041 | NX-R030 | adopted |
| NX-R042 | NX-R031 | adopted |
| NX-R043 | none | not adopted: HTTP/2 priority keys (DEP0194): a key named `priority` or `weight` appears in unrelated option objects; no receiver proof is possible per file. Kept in KB-093. |
| NX-R044 | NX-R044 | adopted |
| NX-R045 | NX-R046 | adopted |
| NX-R046 | none | not adopted: Native addon markers: already covered by `nexus scan` (nativeHints) and `nexus deps` (NATIVE_HINTS, now larger, and the compatibility data). |
| NX-R047 | NX-R047 | adopted |
| NX-R048 | NX-R041 | adopted |
| NX-R049 | NX-R036 | adopted |
| NX-R050 | NX-R037 | adopted |
| NX-R051 | none | not adopted: fs.write with a non-string argument (DEP0162): needs types. Kept in KB-065 (proposed KB-061). |
| NX-R052 | NX-R038 | adopted |
| NX-R053 | none | not adopted: console.assert with a non-string message: the only source is a release-post line, and there is no statement of risk to check against. |
| NX-R054 | none | not adopted: Locale-formatted output persisted or compared: UNPROVEN noise on every toLocaleString call. Kept in KB-062 (proposed KB-058). |
| NX-R055 | none | not adopted: fs.existsSync with a non-string argument (DEP0187): needs types; the End-of-Life row is unreleased. |

## Overlaps kept on purpose

Some proposals restate an existing entry with more detail. Both are kept so that no existing id changes meaning; the newer entry says which one it refines.

- KB-045 (proposed KB-041) refines KB-023 and KB-035 (fs.rmdir recursive).
- KB-043 (proposed KB-039) and KB-094 (proposed KB-090) refine KB-033 (process.binding): KB-043 is the Node 16 deprecation, KB-094 the Node 24 unexposure of six bindings.
- KB-095 (proposed KB-091) restates KB-034 (spawn with shell) as a Node 24 runtime deprecation.
- KB-104 (proposed KB-100) restates KB-032 (Buffer()) for the Node 24 target.
- KB-101 (proposed KB-097) lists the Node 25 removals that include KB-028 and KB-035.
- KB-066 (proposed KB-062) and KB-074 (proposed KB-070) overlap on `--loader`; the flag scan reports it under NX-R044.

## Corrections applied to existing entries

From `research/kb-proposals/knowledge-base-corrections.json`, applied where the research proves them against an official page:

- KB-003, KB-004, KB-005, KB-008: evidence changed from second-hand to verified (proved in `verification-of-second-hand.md`); the unconfirmed details are appended to the action as caveats.
- KB-010: title and action corrected (OpenSSL 3.5 bundled from 24.5.0 and 22.20.0; 22.20+ pins level 1); what 24.0 to 24.4 bundle stays unconfirmed. NX-R035 linked.
- KB-012: title widened to url.format(string) and url.resolve, which call url.parse (application deprecation).
- KB-015: action corrected with the npm 11 engines range (^20.17.0 || >=22.9.0) and the npm 10 range.
- KB-016: introducedIn corrected from 24 to 18 and the source changed to the v18.0.0 release post (the glibc 2.28 floor starts with Node 18). As a result KB-016 is no longer in a plan that starts at 18; KB-057 (proposed KB-053) covers the same floor with the official wording.
- KB-020: detect rules corrected from NX-R007, NX-R008, NX-R009 to NX-R007 and NX-R009, and the text corrected; the other util.is* helpers and util.log were removed in Node 23 and are in KB-086 and KB-087.
- KB-023: title now states the End-of-Life in Node 25 and the source is the DEP0147 deprecations anchor.
- Not applied: any correction whose official source was not read. Only KB-052 stays second-hand.

## Changes made by hand during the merge

- Rule links added from existing entries to new rules: KB-011 to NX-R036; KB-013 to NX-R017, NX-R018, NX-R011; KB-016 to NX-R047; KB-021 to NX-R034; KB-024 to NX-R035 and NX-R045; KB-010 to NX-R035.
- KB-087 (util.log) text and rule link rewritten: NX-R008 now reports it as must-fix, removed in Node 23.
- Research defect fixed: 23 proposed source URLs used a three-digit anchor (`deprecations.html#DEP059`). The page uses four digits (`#DEP0059`); all anchors were normalised, and a test (`test/kb.test.ts`) fails on a three-digit anchor.
- KB-001 (existing): its source field held the text "Node.js 19 release notes" and not a URL. It now holds `https://nodejs.org/en/blog/release/v19.0.0`.
- Per-entry research detail (official wording, detect pattern, unconfirmed points) for KB-036 to KB-104 is in `data/knowledge-base-details.json`, loaded by `loadKbDetails()`.
