import type { SuggestContext } from '../src/recipes/suggest/types.js';

/**
 * T37 lookalikes for the 12 REVIEW-suggest entries (at least two each, plus the ones in the case files).
 * A lookalike is code or config that resembles the pattern but must NOT produce a proposal.
 *  - default: the analyser reports no site at all;
 *  - `noProposal: true`: the analyser may report a REVIEW or UNPROVEN site (a place it looked at and declined), but never a proposal.
 * Suggestions are not recipes, so they are NOT in the shared recipe harness record; test/t37-corpus.test.ts runs every entry here (and the case-file lookalikes).
 */
export interface SuggestLookalike { name: string; file: string; source: string; ctx?: SuggestContext; noProposal?: boolean }

const OPT_IN: SuggestContext = { styleNodeProtocol: true };

export const SUGGEST_LOOKALIKES: Record<string, SuggestLookalike[]> = {
  'nexus.suggest.createcipher-evp-helper': [
    { name: 'createCipheriv is already the target API', file: 'a.js', source: "const crypto = require('crypto');\ncrypto.createCipheriv('aes-256-cbc', key, iv);\n" },
    { name: 'local object named crypto', file: 'a.js', source: "const crypto = { createCipher(a, b) { return a + b; } };\ncrypto.createCipher('aes-256-cbc', pw);\n" },
    { name: 'parameter named crypto', file: 'a.js', source: "function f(crypto, pw) { return crypto.createCipher('aes-256-cbc', pw); }\n" },
    { name: 'another module imported as crypto', file: 'a.mjs', source: "import crypto from './my-crypto.js';\nconst c = crypto.createCipher('aes-256-cbc', pw);\n" },
    { name: 'createCipher named in a string and a comment', file: 'a.js', source: "// crypto.createCipher('aes-256-cbc', pw)\nconst s = \"crypto.createCipher('aes-256-cbc', pw)\";\n" },
    { name: 'createHash is not a cipher', file: 'a.js', source: "const crypto = require('crypto');\nconst h = crypto.createHash('md5').update('x').digest('hex');\n" },
  ],
  'nexus.suggest.dns-result-order': [
    { name: 'real hostname', file: 'a.js', source: "const net = require('net');\nnet.connect({ host: 'db.internal', port: 5432 });\n" },
    { name: 'family option set', file: 'a.js', source: "const net = require('net');\nnet.connect({ host: 'localhost', port: 5432, family: 4 });\n" },
    { name: 'comparison with localhost, not a connection', file: 'a.js', source: "function isLocal(host) { return host === 'localhost'; }\n" },
    { name: 'order already set in code', file: 'a.js', source: "const dns = require('dns');\ndns.setDefaultResultOrder('ipv4first');\nrequire('net').connect({ host: 'localhost', port: 1 });\n" },
    { name: 'localhost only in a comment', file: 'a.js', source: "// the dev database listens on localhost\nconst port = 5432;\n" },
    { name: 'explicit IPv4 address', file: 'a.js', source: "require('net').connect({ host: '127.0.0.1', port: 5432 });\n" },
    { name: 'project already sets the order', file: 'a.js', source: "require('net').connect({ host: 'localhost', port: 1 });\n", ctx: { dnsOrderConfigured: true } },
    { name: 'effective Node 20: verbatim is already the default', file: 'a.js', source: "require('net').connect({ host: 'localhost', port: 1 });\n", ctx: { effectiveNode: '20.11.0' } },
  ],
  'nexus.suggest.types-node-bump': [
    { name: 'other @types package', file: 'package.json', source: '{\n  "devDependencies": { "@types/node-fetch": "^2.0.0" }\n}\n' },
    { name: '@types/nodemailer', file: 'package.json', source: '{\n  "devDependencies": { "@types/nodemailer": "^6.0.0" }\n}\n' },
    { name: 'already at the target major', file: 'package.json', source: '{\n  "devDependencies": { "@types/node": "^24.0.0" }\n}\n' },
    { name: 'newer than the target', file: 'package.json', source: '{\n  "devDependencies": { "@types/node": "^26.1.0" }\n}\n' },
    { name: 'spec with no comparable version', file: 'package.json', source: '{\n  "devDependencies": { "@types/node": "latest" }\n}\n' },
    { name: 'peerDependencies are not installed by this project', file: 'package.json', source: '{\n  "peerDependencies": { "@types/node": "^14.0.0" }\n}\n' },
    { name: 'the name only in prose', file: 'package.json', source: '{\n  "description": "uses @types/node 14 in docs"\n}\n' },
    { name: 'not a package.json', file: 'tsconfig.json', source: '{\n  "devDependencies": { "@types/node": "^14.18.0" }\n}\n' },
  ],
  'nexus.suggest.legacy-provider-flag': [
    { name: 'script without the flag', file: 'package.json', source: '{\n  "scripts": { "build": "webpack" }\n}\n' },
    { name: 'flag in prose (description)', file: 'package.json', source: '{\n  "description": "build needs --openssl-legacy-provider on old setups",\n  "scripts": { "build": "webpack" }\n}\n' },
    { name: 'flag in a Dockerfile comment', file: 'Dockerfile', source: 'FROM node:24\n# do not use --openssl-legacy-provider here\nCMD ["node", "server.js"]\n' },
    { name: 'a different OpenSSL flag', file: 'package.json', source: '{\n  "scripts": { "start": "node --openssl-config=/etc/ssl/x.cnf server.js" }\n}\n' },
    { name: 'a longer token that only starts with the flag', file: 'run.sh', source: 'node --openssl-legacy-provider-extra server.js\n' },
    { name: 'invalid JSON is not read', file: 'package.json', source: '{ "scripts": { "build": "NODE_OPTIONS=--openssl-legacy-provider webpack" ' },
  ],
  'nexus.suggest.buffer-ctor-typed': [
    { name: 'Buffer.from is already the target', file: 'a.ts', source: 'export const f = (s: string) => Buffer.from(s);\n' },
    { name: 'Buffer.alloc is already the target', file: 'a.ts', source: 'export const f = (n: number) => Buffer.alloc(n);\n' },
    { name: 'literal argument belongs to buffer-ctor-literal', file: 'a.ts', source: 'export const b = new Buffer(16);\n' },
    { name: 'local class named Buffer', file: 'a.ts', source: 'class Buffer { constructor(public n: number) {} }\nexport const f = (n: number) => new Buffer(n);\n', noProposal: true },
    { name: 'another module imported as Buffer', file: 'a.ts', source: "import { Buffer } from './mine.js';\nexport const f = (n: number) => new Buffer(n);\n" },
    { name: 'nullable number is not exactly number', file: 'a.ts', source: 'export const f = (n: number | undefined) => new Buffer(n as never);\n', noProposal: true },
    { name: 'union argument', file: 'a.ts', source: 'export const f = (n: number | string) => new Buffer(n);\n', noProposal: true },
    { name: 'JavaScript file has no proof', file: 'a.js', source: 'module.exports = (n) => new Buffer(n);\n', noProposal: true },
  ],
  'nexus.suggest.url-parse-whatwg': [
    { name: 'new URL is already WHATWG', file: 'a.js', source: "const h = new URL('https://a.example/x').hostname;\n" },
    { name: 'local object named url', file: 'a.js', source: "const url = { parse(s) { return s; } };\nurl.parse('https://a.example/x');\n" },
    { name: 'WHATWG URL.parse static', file: 'a.js', source: "const u = URL.parse('https://a.example/x');\n" },
    { name: 'another module imported as url', file: 'a.mjs', source: "import url from './my-url.js';\nurl.parse('https://a.example/x').hostname;\n" },
    { name: 'relative argument (req.url) stays', file: 'a.js', source: "const url = require('url');\nconst p = url.parse(req.url).pathname;\n", noProposal: true },
    { name: '.query does not exist on URL', file: 'a.js', source: "const url = require('url');\nconst q = url.parse('https://a.example/x?y=1', true).query;\n", noProposal: true },
    { name: '.port differs for default ports', file: 'a.js', source: "const url = require('url');\nconst p = url.parse('https://a.example/x').port;\n", noProposal: true },
    { name: '.search is null on url.parse and empty on URL', file: 'a.js', source: "const url = require('url');\nconst s = url.parse('https://a.example/x').search;\n", noProposal: true },
    { name: 'IPv6 host brackets differ', file: 'a.js', source: "const url = require('url');\nconst h = url.parse('https://[::1]:3000/x').hostname;\n", noProposal: true },
    { name: 'dot segments are normalised by URL', file: 'a.js', source: "const url = require('url');\nconst p = url.parse('https://a.example/a/../b').pathname;\n", noProposal: true },
    { name: 'the whole result is passed on', file: 'a.js', source: "const url = require('url');\nconst u = url.parse('https://a.example/x');\nuse(u);\n", noProposal: true },
    { name: 'a relative literal', file: 'a.js', source: "const url = require('url');\nconst p = url.parse('/a?b=1').pathname;\n", noProposal: true },
    { name: 'a numeric host: URL would treat it as IPv4', file: 'a.js', source: "const url = require('url');\nconst h = url.parse('http://0x7f.1/').hostname;\n", noProposal: true },
  ],
  'nexus.suggest.http-outgoing-headers': [
    { name: 'unrelated _headers on a plain object', file: 'a.js', source: 'const o = { _headers: {} };\nlog(o._headers);\n' },
    { name: 'this._headers inside a user class', file: 'a.js', source: 'class Box { get() { return this._headers; } }\n' },
    { name: 'getHeaders is already the target', file: 'a.js', source: "const http = require('http');\nhttp.createServer((req, res) => { log(res.getHeaders()); });\n" },
    { name: '_headers of a local variable', file: 'a.js', source: 'const meta = makeMeta();\nconst o = { _headers: meta };\nlog(o._headers);\n' },
    { name: 'a response in a function that is not http.createServer', file: 'a.js', source: 'function handle(req, res) { return res._headers; }\n', noProposal: true },
    { name: 'write site stays', file: 'a.js', source: "const http = require('http');\nhttp.createServer((req, res) => { res._headers = {}; });\n", noProposal: true },
    { name: 'write through the object stays', file: 'a.js', source: "const http = require('http');\nhttp.createServer((req, res) => { res._headers.x = 1; });\n", noProposal: true },
    { name: 'delete through the object stays', file: 'a.js', source: "const http = require('http');\nhttp.createServer((req, res) => { delete res._headers.x; });\n", noProposal: true },
    { name: '_headerNames is not an array: only Object.keys is proposed', file: 'a.js', source: "const http = require('http');\nhttp.createServer((req, res) => { log(res._headerNames); });\n", noProposal: true },
  ],
  'nexus.suggest.process-assert': [
    { name: 'console.assert is another API', file: 'a.js', source: "console.assert(ok, 'bad');\n" },
    { name: 'local object named process', file: 'a.js', source: "const process = { assert(a, m) {} };\nprocess.assert(ok, 'bad');\n" },
    { name: 'parameter named process', file: 'a.js', source: "function f(process) { process.assert(ok, 'bad'); }\n" },
    { name: 'assert is already used', file: 'a.js', source: "const assert = require('assert');\nassert(ok, 'bad');\n" },
    { name: 'assert.ok', file: 'a.js', source: "const assert = require('assert');\nassert.ok(ok, 'bad');\n" },
    { name: 'no message: the default message differs', file: 'a.js', source: 'process.assert(ok);\n', noProposal: true },
    { name: 'the name assert belongs to something else', file: 'a.js', source: "const assert = myOwnAssert;\nprocess.assert(ok, 'bad');\n", noProposal: true },
  ],
  'nexus.suggest.util-is-error': [
    { name: 'lodash isError', file: 'a.js', source: "const _ = require('lodash');\n_.isError(e);\n" },
    { name: 'local object named util', file: 'a.js', source: 'const util = { isError(x) { return !!x; } };\nutil.isError(e);\n' },
    { name: 'util.types.isNativeError', file: 'a.js', source: "const util = require('util');\nutil.types.isNativeError(e);\n" },
    { name: 'instanceof is already the proposal', file: 'a.js', source: 'if (e instanceof Error) log(e);\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util) { return util.isError(e); }\n' },
    { name: 'no argument', file: 'a.js', source: "const util = require('util');\nutil.isError();\n", noProposal: true },
    { name: 'spread argument', file: 'a.js', source: "const util = require('util');\nutil.isError(...xs);\n", noProposal: true },
    { name: 'direct require call', file: 'a.js', source: "require('util').isError(e);\n", noProposal: true },
    { name: 'comment inside the call', file: 'a.js', source: "const util = require('util');\nutil.isError(/* why */ e);\n", noProposal: true },
  ],
  'nexus.suggest.fs-rmdir-recursive': [
    { name: 'rmSync is already the target', file: 'a.js', source: "const fs = require('fs');\nfs.rmSync(dir, { recursive: true, force: true });\n" },
    { name: 'rmdir without recursive is correct', file: 'a.js', source: "const fs = require('fs');\nfs.rmdirSync(dir);\n" },
    { name: 'rmdir with recursive false', file: 'a.js', source: "const fs = require('fs');\nfs.rmdirSync(dir, { recursive: false });\n" },
    { name: 'rmdir with a callback only', file: 'a.js', source: "const fs = require('fs');\nfs.rmdir(dir, cb);\n" },
    { name: 'local object named fs', file: 'a.js', source: 'const fs = { rmdirSync(d, o) {} };\nfs.rmdirSync(dir, { recursive: true });\n' },
    { name: 'options not a literal', file: 'a.js', source: "const fs = require('fs');\nfs.rmdirSync(dir, opts);\n" },
    { name: 'other options next to recursive', file: 'a.js', source: "const fs = require('fs');\nfs.rmdirSync(dir, { recursive: true, maxRetries: 2 });\n", noProposal: true },
    { name: 'named import needs an import edit', file: 'a.js', source: "import { rmdirSync } from 'fs';\nrmdirSync(dir, { recursive: true });\n", noProposal: true },
    { name: 'runtime older than fs.rm (14.14)', file: 'a.js', source: "const fs = require('fs');\nfs.rmdirSync(dir, { recursive: true });\n", ctx: { effectiveNode: '14.3.1' }, noProposal: true },
  ],
  'nexus.suggest.node-protocol-prefix': [
    { name: 'fs-extra is an npm package', file: 'a.js', source: "const fse = require('fs-extra');\n", ctx: OPT_IN },
    { name: 'relative module named fs', file: 'a.js', source: "const fs = require('./fs');\n", ctx: OPT_IN },
    { name: 'already prefixed', file: 'a.js', source: "const fs = require('node:fs');\n", ctx: OPT_IN },
    { name: 'a dynamic specifier', file: 'a.js', source: 'const m = require(name);\n', ctx: OPT_IN },
    { name: 'not opted in: nothing is reported', file: 'a.js', source: "const fs = require('fs');\n" },
    { name: 'opted out explicitly', file: 'a.js', source: "const fs = require('fs');\n", ctx: { styleNodeProtocol: false } },
    { name: 'a local function named require', file: 'a.js', source: "function require(x) { return x; }\nrequire('fs');\n", ctx: OPT_IN },
    { name: 'the name in a plain string', file: 'a.js', source: "const label = 'fs';\n", ctx: OPT_IN },
    { name: 'jest.mock of the bare name', file: 'a.js', source: "jest.mock('fs');\nconst fs = require('fs');\n", ctx: OPT_IN, noProposal: true },
    { name: 'a mocking tool in package.json', file: 'a.js', source: "const fs = require('fs');\n", ctx: { styleNodeProtocol: true, mockingTools: ['proxyquire'] }, noProposal: true },
    { name: 'runtime older than 16', file: 'a.js', source: "const fs = require('fs');\n", ctx: { styleNodeProtocol: true, effectiveNode: '14.0.0' }, noProposal: true },
  ],
  'nexus.suggest.events-listenercount': [
    { name: 'method form', file: 'a.js', source: "em.listenerCount('x');\n" },
    { name: 'the revoked deprecation is never reported', file: 'a.js', source: "const events = require('events');\nevents.listenerCount(em, 'x');\n" },
    { name: 'EventEmitter.listenerCount', file: 'a.js', source: "const { EventEmitter } = require('events');\nEventEmitter.listenerCount(em, 'x');\n" },
    { name: 'direct require', file: 'a.js', source: "require('events').listenerCount(em, 'x');\n" },
  ],
};
