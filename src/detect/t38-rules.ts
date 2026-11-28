import type { DetectRule } from './rules.js';

/**
 * T38: detect-only rules NX-R049 to NX-R060 from the capability catalogue (research/capability-design/recipes/catalogue.md,
 * the DETECT entries marked NEW, plus NX-R060 for the one EXISTS entry the engine did not cover).
 *
 * Rules state only what an official Node.js page, an executed experiment (research/capability-design/recipes/experiments, run on
 * Node 16.20.2, 18.20.8, 22.23.5 and 24.22.3) or an existing verified knowledge-base entry says. Where a point is judgement or
 * second-hand, `limitations` says so. The detectors live in t38-checks.ts (source code) and t38-config-rules.ts (configuration
 * text). This file only holds the metadata, so the plan, report and docs see one table.
 *
 * Imports only a type from rules.ts: rules.ts spreads T38_RULES into ALL_RULES, so a value import would be circular.
 */
const PER_FILE = 'Analysis is per file: a re-export, wrapper or alias defined in another file is not followed.';
const NO_DEPS = 'Usage inside dependencies (node_modules) is not scanned.';
const DEP = (code: string): string => `https://nodejs.org/api/deprecations.html#DEP${code}`;

export const T38_RULES: DetectRule[] = [
  { id: 'NX-R049', module: 'http', members: [], shape: 'call', severity: 'requires-testing', sinceMajor: 19,
    message: 'A request is made with the global agent (no agent option). Since Node 19 http.globalAgent and https.globalAgent use keep-alive by default (v19.0.0 release notes; executed: keepAlive false on 16.20.2 and 18.20.8, true on 22.23.5 and 24.22.3), and the default waiting window is 5 seconds. A peer, load balancer or partner that closes idle sockets sooner can cause intermittent ECONNRESET when a socket is reused. Whether that happens depends on the upstream and cannot be seen in the code. Set an explicit agent (keepAlive and a timeout below the upstream idle timeout) or retry idempotent calls, and test partner calls. Detect only: the right choice is a design decision.',
    source: 'https://nodejs.org/api/http.html', confidence: 'UNPROVEN',
    limitations: [PER_FILE, NO_DEPS, 'The effect on a given upstream is not knowable statically, so every finding is UNPROVEN (a place to test, not a defect).',
      'Only http.request/get and https.request/get with a proven node:http or node:https binding are examined; fetch, axios, node-fetch and got are not.',
      'A file that assigns http.globalAgent or https.globalAgent is treated as configured; an agent set in another file is not seen.',
      'Options held in a variable are followed one step when the variable is initialised with an object literal; otherwise the site is reported as UNPROVEN.'] },
  { id: 'NX-R050', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 22,
    message: 'A string or regular expression that matches V8 JSON.parse error wording is used in an assertion or a comparison. The wording differs between Node lines (executed: "Unexpected token u in JSON at position 0" on 16.20.2 and 18.20.8, "\\"undefined\\" is not valid JSON" on 22.23.5 and 24.22.3). A test that matches the message text fails, and production code that branches on the message changes behaviour silently. Assert the error type (SyntaxError) or add a try/catch that does not inspect the text. Detect only: V8 messages are not a stable interface.',
    source: 'https://nodejs.org/api/errors.html', confidence: 'UNPROVEN',
    limitations: [PER_FILE, 'Matches the wording only; which function threw (JSON.parse or a custom parser that copies the text) is not proven, so every finding is UNPROVEN.',
      'Executed on Node 16.20.2, 18.20.8, 22.23.5 and 24.22.3 only: the first line with the new wording (19, 20 or 21) was not run.',
      'Only literal strings and regular expressions are read; a message held in a variable or built at run time is not seen.'] },
  { id: 'NX-R051', module: 'process', members: [], severity: 'requires-testing', sinceMajor: 15,
    message: 'A function declared async in this file is called as a statement without await, return, void, .catch() or a second .then() argument. If the promise rejects, nothing handles it. Since Node 15 an unhandled rejection terminates the process (DEP0018, End-of-Life in v15.0.0: "By default, promise rejections that are not handled terminate the Node.js process with a non-zero exit code"); Node 14 only warned. Add await or a .catch() that logs, so the failure is handled where it happens. Do not add a process-level unhandledRejection handler to hide it: that changes failure semantics and keeps the defect.',
    source: DEP('0018'), confidence: 'UNPROVEN',
    limitations: [PER_FILE, NO_DEPS, 'Only calls to an async function or async method declared in the same file are reported; a promise returned by an imported function, a method on an unknown object or a thenable is not seen.',
      'Whether the function can actually reject is not known, so every finding is UNPROVEN (a candidate).',
      'Complements NX-R034 (.then() without a rejection handler, async executors and async listeners).'] },
  { id: 'NX-R052', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 24,
    message: 'package.json declares a build or test tool whose declared version range starts at a line from the Node 14 era (jest or ts-jest below 27, ts-node below 10, mocha below 9, webpack below 5, webpack-cli below 4). NEXUS has no evidence about whether that line runs on Node 24: the thresholds are a judgement, not a measured result. Test and build tooling tends to fail before any application code runs. Check the tool release notes for Node 24 support and the version approved in the LEAP registry, then plan the upgrade. NEXUS reports the package name and range only and never edits dependencies.',
    source: 'https://nodejs.org/api/cli.html', confidence: 'UNPROVEN',
    limitations: ['Second-hand: no executed or official evidence exists for the listed tools on Node 24; only the dependency fingerprint is reported.', 'Only package.json dependencies and devDependencies are read; the lockfile, .npmrc and npm 11 lockfile strictness are not examined.',
      'A range NEXUS cannot read (a tag, a URL, a workspace reference) is not reported.', 'The thresholds are a short fixed list and are not a compatibility database; the dependency compatibility database (nexus deps) is the place for evidence.'] },
  { id: 'NX-R053', module: 'config', members: [], severity: 'requires-testing', sinceMajor: 19,
    message: 'A relative import has no file extension, or names a directory. The Node.js ESM documentation (mandatory file extensions) requires the full file name for relative specifiers in import and import(), so an import like this fails at load time with ERR_MODULE_NOT_FOUND. The --experimental-specifier-resolution flag that let such imports work was removed in Node 19 (v19.0.0 release notes). Adding the extension is a human decision: for TypeScript it depends on moduleResolution and on what the build emits, and bundlers may expect the extensionless form.',
    source: 'https://nodejs.org/api/esm.html#mandatory-file-extensions', confidence: 'REVIEW',
    limitations: [PER_FILE, 'Second-hand: the mandatory-extension rule is documented on the official ESM page, which was not re-read for this rule, and the import failure was not executed; the flag acceptance on Node 24.22.3 was executed and says nothing about imports.',
      'Reported for static relative specifiers in .mjs, .mts, .js and .jsx files that use import or export declarations, and for dynamic import() with a static relative specifier in any JavaScript or TypeScript file. TypeScript (.ts, .tsx) static imports are not reported: whether the compiled output is ES modules depends on tsconfig, which this check cannot read.',
      'A .js file in a CommonJS package that happens to contain import syntax is a syntax error before it is a resolution error; it is still reported.', 'import type and export type declarations are skipped.'] },
  { id: 'NX-R054', module: 'child_process', members: ['spawn', 'spawnSync'], shape: 'call', severity: 'must-fix', sinceMajor: 18,
    message: 'child_process.spawn or spawnSync is called with a .bat or .cmd file and without the shell option. After the April 2024 security releases (18.20.2, 20.12.2, 21.7.3) Node.js errors with EINVAL on Windows in this case (CVE-2024-27980; the advisory: "Node.js will now error with EINVAL if a .bat or .cmd file is passed to child_process.spawn and child_process.spawnSync without the shell option set"). Linux containers are not affected; Windows hosts, such as developer VDIs and build helpers, are. Adding shell: true reopens the injection risk the fix closed: arguments must be validated by a person, so NEXUS does not rewrite it. Prefer running the underlying executable or script directly.',
    source: 'https://nodejs.org/en/blog/vulnerability/april-2024-security-releases-2', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Windows behaviour was not executed (no Windows host); the claim rests on the official advisory page.',
      'execFile, execFileSync and fork are not named on the advisory page and are not reported.', 'The command is read from a string literal, a conditional of string literals, or a const initialised with one; a command built at run time is not seen.',
      'Options held in a variable, or a shell property whose value is not a literal, make the site UNPROVEN.'] },
  { id: 'NX-R055', module: 'http', members: ['createServer'], shape: 'call', severity: 'requires-testing', sinceMajor: 18,
    message: 'http.createServer or https.createServer is called and the file sets none of requestTimeout, headersTimeout and keepAliveTimeout. Executed defaults: requestTimeout 0 (no timeout) on Node 16.20.2 and 300000 on 18.20.8 through 24.22.3; headersTimeout 60000 and keepAliveTimeout 5000 on all of them. The v18.0.0 release notes say that when the timeouts expire the server answers 408 and closes the connection, so a request that takes more than five minutes (a large upload, a slow client) is now cut. The right values are a service decision, so no rewrite is offered; set them explicitly (0 disables a timeout and its protection).',
    source: 'https://nodejs.org/api/http.html', confidence: 'UNPROVEN',
    limitations: [PER_FILE, NO_DEPS, 'Frameworks that create the server themselves (app.listen, fastify) are not seen; only a direct http/https createServer call is.',
      'A property assignment named requestTimeout, headersTimeout or keepAliveTimeout anywhere in the file counts as configured, even on another object.',
      'Whether any request in the service runs longer than the default is a runtime fact, so every finding is UNPROVEN.', 'http2.createServer has different timeout options and is not examined.'] },
  { id: 'NX-R056', module: 'child_process', members: [], severity: 'must-fix', sinceMajor: 24,
    message: 'A Node.js flag that Node 24 rejects at start-up (exit code 9, executed on 24.22.3 for --trace-atomics-wait, --no-experimental-fetch, --no-experimental-global-customevent, --no-experimental-global-webcrypto, --experimental-permission, --experimental-policy, --experimental-network-imports, --experimental-default-type, --experimental-async-context-frame, the --harmony-* and import-assertion flags in the experiment) is passed in execArgv, in spawn arguments, in NODE_OPTIONS, or in a deployment file that the flag recipe does not edit. The child process or container will not start. Do not just delete a --no-experimental-* flag: that turns the feature on, so a deliberate opt-out becomes an opt-in. Decide per flag.',
    source: 'https://nodejs.org/api/cli.html', confidence: 'REVIEW',
    limitations: [PER_FILE, 'The flag list is the set that exited with 9 in the executed experiment on Node 24.22.3 (CLI and NODE_OPTIONS); other flags removed in earlier majors are in NX-R044. Behaviour on 22 and earlier was not executed.',
      'Code: execArgv of fork, spawn and spawnSync, spawn arguments after node or process.execPath, and env.NODE_OPTIONS string literals are read. A flag assembled from variables is not seen.',
      'Configuration: PM2 files, compose files and Kubernetes or Helm manifests (YAML under k8s, kubernetes, manifests, deploy, helm, charts, openshift or kustomize directories, and files named like a deployment) are read as text; flags already reported by NX-R044 in PM2 and compose files are not reported twice.', '.env files are never read.'] },
  { id: 'NX-R057', module: 'process', members: [], severity: 'requires-testing', sinceMajor: 22,
    message: 'Code reacts to ERR_REQUIRE_ESM and falls back to import(). From Node 22.12.0 and 20.19.0 require() loads synchronous ES modules without a flag (the default from 23.0.0), and ERR_REQUIRE_ESM is no longer thrown for them (Node.js modules documentation). The fallback may now be dead code, or still needed on an older Node; for a module with top-level await the error is ERR_REQUIRE_ASYNC_MODULE instead. Decide per call, retest dual packages, bundlers and loaders. Not rewritten.',
    source: 'https://nodejs.org/api/modules.html#loading-ecmascript-modules-using-require', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Behaviour of require(esm) on Node 24 was not executed.',
      'Reported where the string ERR_REQUIRE_ESM and a dynamic import() call are in the same catch clause or function. A fallback that tests the message text, or an error code held in a variable, is not seen.', 'Overlaps NX-R041, which reports the comparison itself; this rule reports the whole fallback.'] },
  { id: 'NX-R058', module: 'process', members: ['version', 'versions'], severity: 'recommended', sinceMajor: 24,
    message: 'The code reads process.version or process.versions.node, typically to branch on the Node.js major. Comparisons written for older majors become dead branches on Node 24, and a comparison that parses the version text as a string or assumes a one- or two-digit major can pick the wrong branch. Review each gate and remove the branches for majors you no longer support.',
    source: 'https://nodejs.org/api/process.html#processversion', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Second-hand: no executed evidence; the property meaning is from the official process documentation, which was not re-read for this rule.',
      'Every read is reported except an argument of a console call or a value inside an object literal (reporting). Where the value is stored and compared later is not followed.', 'process.versions properties other than node (v8, openssl, uv) are not reported.'] },
  { id: 'NX-R059', module: 'process', members: ['fetch', 'AbortController', 'Headers', 'FormData', 'Blob', 'Request', 'Response'], severity: 'recommended', sinceMajor: 18,
    message: 'Code assigns or installs a global fetch-family object (fetch, Headers, Request, Response, FormData, Blob, AbortController), or imports a polyfill package for them for its side effect. Node 18 and later provide fetch, Headers, Request, Response, FormData and Blob natively (executed: typeof fetch is "undefined" on 16.20.2 and "function" on 18.20.8 to 24.22.3) and Node 15 added AbortController. A polyfill assigned unconditionally replaces the native implementation, and behaviour can differ (timeouts, redirects, streaming, error types). Remove it, or keep it behind a guard only while Node 16 or older must be supported.',
    source: 'https://nodejs.org/api/globals.html#fetch', confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'An assignment guarded by a check that the global is missing (for example `if (!globalThis.fetch)`, `||=` or `??=`) does not replace the native implementation and is not reported.',
      'The list of polyfill package names (node-fetch/polyfill, isomorphic-fetch, whatwg-fetch, cross-fetch/polyfill, isomorphic-unfetch, abort-controller/polyfill, formdata-polyfill, fetch-blob/polyfill) is second-hand; a side-effect import of any other package is not seen.',
      'Whether a given polyfill package replaces an existing global or only fills a missing one is not checked.',
      'Only the globals global and globalThis are examined; window and self do not exist in Node.', 'A local variable named fetch is not the global and is not reported.'] },
  { id: 'NX-R060', module: 'fs', members: ['exists'], severity: 'recommended', sinceMajor: 16,
    message: 'fs.exists (DEP0034) or Buffer#slice on a proven Buffer (DEP0158) was found. Both are documentation-only deprecations that still work on Node 24. fs.exists(path, callback) is deprecated in favour of fs.stat() or fs.access(); buffer.slice(start, end) is deprecated because it is not compatible with Uint8Array.prototype.slice(), and the deprecation text names buffer.subarray as doing the same thing. The two differ from other slice methods in aliasing (a Buffer slice is a view), so do not change Array or Uint8Array slice calls. Detect only.',
    source: DEP('0158'), confidence: 'REVIEW',
    limitations: [PER_FILE, NO_DEPS, 'Buffer#slice is reported only where the receiver is proven in the same file: a variable assigned from Buffer.from/alloc/allocUnsafe/concat, crypto.randomBytes or fs.readFileSync without an encoding, or such a call directly. Any other .slice() is not reported.',
      'Documentation-only deprecations are not removals; nothing here blocks a Node 24 upgrade.', 'DEP0174 and DEP0194 (also in the catalogue entry) are not covered; fs.Stats() is NX-R030.'] },
];
