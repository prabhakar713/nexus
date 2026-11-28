import { describe, it, expect } from 'vitest';
import { analyseText, detectInConfigText } from '../src/detect/index.js';
import { ALL_RULES } from '../src/detect/rules.js';
import { loadKnowledgeBase } from '../src/kb/index.js';

/** `rule:confidence` for the findings of one rule in a source text. */
const of = (rule: string, src: string, file = 'a.js') => analyseText(file, src).findings.filter((f) => f.ruleId === rule).map((f) => `${f.ruleId}:${f.confidence}`);
const sev = (rule: string, src: string, file = 'a.js') => analyseText(file, src).findings.filter((f) => f.ruleId === rule).map((f) => f.severity);
const unproven = (src: string, file = 'a.js') => analyseText(file, src).unproven.map((u) => u.reason);
const cfg = (rule: string, file: string, text: string, exists?: (rel: string) => boolean) => detectInConfigText(file, text, exists).filter((f) => f.ruleId === rule);

describe('NX-R063 the global Error stack-trace API', () => {
  it('captureStackTrace and prepareStackTrace on the global Error are reported', () => {
    expect(of('NX-R063', 'Error.captureStackTrace(this, MoneyError);\n')).toEqual(['NX-R063:REVIEW']);
    expect(of('NX-R063', 'const prev = Error.prepareStackTrace;\nError.prepareStackTrace = function (_err, sites) { return sites; };\n')).toEqual(['NX-R063:REVIEW', 'NX-R063:REVIEW']);
  });
  it('a local Error and a plain stack split are not reported', () => {
    expect(of('NX-R063', 'const Error = require("./err");\nError.captureStackTrace(this);\n')).toEqual([]);
    expect(of('NX-R063', 'const frames = (err.stack || "").split("\\n");\n')).toEqual([]);
  });
});

describe('NX-R061 domain and NX-R062 module.parent (documentation-only)', () => {
  it('require and import of domain are reported, and a different package is not', () => {
    expect(of('NX-R061', "const domain = require('domain');\n")).toEqual(['NX-R061:REVIEW']);
    expect(of('NX-R061', "import domain from 'node:domain';\n", 'a.mjs')).toEqual(['NX-R061:SAFE']);
    expect(of('NX-R061', "const domain = require('./domain');\n")).toEqual([]);
  });
  it('the free CommonJS module.parent is reported; another object is not', () => {
    expect(of('NX-R062', 'if (!module.parent) main();\n')).toEqual(['NX-R062:SAFE']);
    expect(of('NX-R062', "const { parent } = require('module');\n", )).toEqual([]);
    expect(of('NX-R062', 'const module = require("./job");\nif (module.parent) module.parent();\n')).toEqual([]);
    expect(of('NX-R062', 'module.exports = { parent: 1 };\n')).toEqual([]);
  });
});

describe('NX-R035 pbkdf2 without a digest (DEP0009)', () => {
  it('a missing digest is reported and a string digest is not', () => {
    expect(of('NX-R035', "const crypto = require('crypto');\ncrypto.pbkdf2Sync(password, salt, 1000, 32);\n")).toEqual(['NX-R035:SAFE']);
    expect(of('NX-R035', "const crypto = require('crypto');\ncrypto.pbkdf2(password, salt, 1000, 32, cb);\n")).toEqual(['NX-R035:SAFE']);
    expect(of('NX-R035', "const crypto = require('crypto');\ncrypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256');\n")).toEqual([]);
    expect(of('NX-R035', "const crypto = require('crypto');\ncrypto.pbkdf2(password, salt, 100000, 32, 'sha256', cb);\n")).toEqual([]);
  });
});

describe('NX-R016 util.is* removed in Node 23 (DEP0045 to DEP0058)', () => {
  it.each(['isBoolean', 'isBuffer', 'isDate', 'isError', 'isFunction', 'isNull', 'isNullOrUndefined', 'isNumber', 'isObject', 'isPrimitive', 'isRegExp', 'isString', 'isSymbol', 'isUndefined'])('%s is must-fix', (m) => {
    expect(of('NX-R016', `import util from 'util';\nutil.${m}(x);\n`, 'a.mjs')).toEqual(['NX-R016:SAFE']);
    expect(sev('NX-R016', `const util = require('node:util');\nutil.${m}(x);\n`)).toEqual(['must-fix']);
  });
  it('a named import and a destructured require', () => {
    expect(of('NX-R016', "import { isString } from 'node:util';\n", 'a.mjs')).toEqual(['NX-R016:SAFE']);
    expect(of('NX-R016', "const { isBuffer } = require('util');\n")).toEqual(['NX-R016:SAFE']);
  });
  it('NEGATIVE: util.isArray belongs to NX-R009, util.types.isDate and a local util object are not reported', () => {
    expect(of('NX-R016', "import util from 'util';\nutil.isArray(x);\nutil.types.isDate(x);\nutil.promisify(f);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R016', 'const util = { isString() {} };\nutil.isString(x);\n')).toEqual([]);
    expect(of('NX-R016', "import util from './util.js';\nutil.isString(x);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R009', "import util from 'util';\nutil.isArray(x);\nutil.isString(x);\n", 'a.mjs')).toEqual(['NX-R009:SAFE']);
  });
});

describe('NX-R008 util.log is must-fix (removed in Node 23, DEP0059)', () => {
  it('is must-fix and cites the deprecations page', () => {
    expect(sev('NX-R008', "import util from 'util';\nutil.log('x');\n", 'a.mjs')).toEqual(['must-fix']);
    const r = ALL_RULES.find((x) => x.id === 'NX-R008')!;
    expect(r.source).toBe('https://nodejs.org/api/deprecations.html#DEP0059');
    expect(r.message).not.toMatch(/OpenRewrite/);
    expect(r.limitations.join(' ')).not.toMatch(/Second-hand/);
  });
  it('NEGATIVE: console.log and a local log function', () => {
    expect(of('NX-R008', "console.log('x');\nconst util = { log() {} };\nutil.log('x');\n")).toEqual([]);
  });
});

describe('NX-R017 Dirent.path (DEP0178, removed in Node 24)', () => {
  it('for-of over readdirSync with withFileTypes', () => {
    expect(of('NX-R017', "import fs from 'fs';\nfor (const d of fs.readdirSync(p, { withFileTypes: true })) {\n  use(d.path);\n}\n", 'a.mjs')).toEqual(['NX-R017:REVIEW']);
  });
  it('a variable, array callbacks, await of the promises API, opendir', () => {
    expect(of('NX-R017', "import fs from 'fs';\nconst entries = fs.readdirSync(p, { withFileTypes: true });\nentries.forEach((e) => use(e.path));\n", 'a.mjs')).toEqual(['NX-R017:REVIEW']);
    expect(of('NX-R017', "import fs from 'fs';\nconst entries = await fs.promises.readdir(p, { withFileTypes: true });\nentries.filter((e) => e.isFile()).map((e) => e.path);\n", 'a.mjs')).toEqual(['NX-R017:REVIEW']);
    expect(of('NX-R017', "import { readdir } from 'fs/promises';\nfor (const e of await readdir(p, { withFileTypes: true })) use(e.path);\n", 'a.mjs')).toEqual(['NX-R017:REVIEW']);
    expect(of('NX-R017', "import fs from 'fs';\nconst dir = await fs.promises.opendir(p);\nfor await (const e of dir) use(e.path);\n", 'a.mjs')).toEqual(['NX-R017:REVIEW']);
  });
  it('the callback form of readdir', () => {
    expect(of('NX-R017', "const fs = require('fs');\nfs.readdir(p, { withFileTypes: true }, (err, entries) => {\n  entries.forEach((e) => use(e.path));\n});\n")).toEqual(['NX-R017:REVIEW']);
  });
  it('NEGATIVE: no withFileTypes (strings), parentPath, .path of other objects, a local fs object', () => {
    expect(of('NX-R017', "import fs from 'fs';\nfor (const d of fs.readdirSync(p)) use(d.path);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R017', "import fs from 'fs';\nfor (const d of fs.readdirSync(p, { withFileTypes: true })) use(d.parentPath, d.name);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R017', "const req = { path: '/x' };\nuse(req.path);\nconst s = fs.createReadStream(f);\nuse(s.path);\n")).toEqual([]);
    expect(of('NX-R017', "const fs = { readdirSync() { return []; } };\nfor (const d of fs.readdirSync(p, { withFileTypes: true })) use(d.path);\n")).toEqual([]);
    expect(of('NX-R017', "import fs from 'fs';\nfor (const d of fs.readdirSync(p, { withFileTypes: false })) use(d.path);\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R018 fs.truncate with a file descriptor (DEP0081)', () => {
  it('a number literal is SAFE', () => {
    expect(of('NX-R018', "import fs from 'fs';\nfs.truncate(3, 0, cb);\nfs.truncateSync(3, 0);\n", 'a.mjs')).toEqual(['NX-R018:SAFE', 'NX-R018:SAFE']);
  });
  it('a descriptor from openSync, .fd or the open callback is REVIEW', () => {
    expect(of('NX-R018', "import fs from 'fs';\nconst fd = fs.openSync(p, 'r+');\nfs.truncateSync(fd, 0);\n", 'a.mjs')).toEqual(['NX-R018:REVIEW']);
    expect(of('NX-R018', "import fs from 'fs';\nfs.truncate(stream.fd, 0, cb);\n", 'a.mjs')).toEqual(['NX-R018:REVIEW']);
    expect(of('NX-R018', "const fs = require('fs');\nfs.open(p, 'r+', (err, fd) => {\n  fs.truncate(fd, 0, cb);\n});\n")).toEqual(['NX-R018:REVIEW']);
  });
  it('NEGATIVE: a path, a path variable from a string, fs.promises.truncate, ftruncate, a local fs', () => {
    expect(of('NX-R018', "import fs from 'fs';\nfs.truncate('/tmp/x', 0, cb);\nfs.truncateSync(`${dir}/x`, 0);\nfs.truncate(dir + '/x', 0, cb);\nconst p = '/tmp/y';\nfs.truncate(p, 0, cb);\nfs.ftruncate(3, 0, cb);\nfs.promises.truncate(3, 0);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R018', 'const fs = { truncate() {} };\nfs.truncate(3, 0);\n')).toEqual([]);
  });
  it('a first argument of unknown origin is UNPROVEN, never CLEAN', () => {
    expect(unproven("import fs from 'fs';\nfs.truncate(handle, 0, cb);\n", 'a.mjs')).toEqual(['unknown-arguments']);
  });
});

describe('NX-R019 zlib.bytesRead (DEP0108)', () => {
  it('on a variable assigned from zlib.create* or new zlib.*, and on a direct call chain', () => {
    expect(of('NX-R019', "import zlib from 'zlib';\nconst gz = zlib.createGzip();\nuse(gz.bytesRead);\n", 'a.mjs')).toEqual(['NX-R019:REVIEW']);
    expect(of('NX-R019', "import { createGunzip } from 'node:zlib';\nconst g = createGunzip();\nuse(g.bytesRead);\n", 'a.mjs')).toEqual(['NX-R019:REVIEW']);
    expect(of('NX-R019', "const zlib = require('zlib');\nconst d = new zlib.Deflate();\nuse(d.bytesRead);\nuse(zlib.createGzip().bytesRead);\n")).toEqual(['NX-R019:REVIEW', 'NX-R019:REVIEW']);
  });
  it('NEGATIVE: sockets, bytesWritten, a variable not from zlib, a local zlib', () => {
    expect(of('NX-R019', "import net from 'net';\nimport zlib from 'zlib';\nconst s = net.connect(1);\nuse(s.bytesRead);\nconst gz = zlib.createGzip();\nuse(gz.bytesWritten);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R019', "const zlib = { createGzip() { return {}; } };\nconst g = zlib.createGzip();\nuse(g.bytesRead);\n")).toEqual([]);
  });
});

describe('NX-R020 / NX-R021 / NX-R022 / NX-R023 removed members', () => {
  it('tls.parseCertString', () => {
    expect(of('NX-R020', "import tls from 'tls';\ntls.parseCertString(s);\n", 'a.mjs')).toEqual(['NX-R020:SAFE']);
    expect(of('NX-R020', 'const tls = { parseCertString() {} };\ntls.parseCertString(s);\n')).toEqual([]);
  });
  it('module.createRequireFromPath, but not the CommonJS module object and not createRequire', () => {
    expect(of('NX-R021', "import module from 'module';\nmodule.createRequireFromPath(f);\n", 'a.mjs')).toEqual(['NX-R021:SAFE']);
    expect(of('NX-R021', "import { createRequire } from 'module';\ncreateRequire(import.meta.url);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R021', "module.exports = {};\nmodule.createRequireFromPath(f);\n")).toEqual([]);
  });
  it.each(['enroll', 'unenroll', 'active', '_unrefActive'])('timers.%s is must-fix', (m) => {
    expect(of('NX-R022', `import timers from 'timers';\ntimers.${m}(t, 10);\n`, 'a.mjs')).toEqual(['NX-R022:SAFE']);
  });
  it('NEGATIVE: timers/promises and setTimeout', () => {
    expect(of('NX-R022', "import timers from 'timers/promises';\ntimers.setTimeout(10);\nsetTimeout(f, 1);\nconst t = { active() {} };\nt.active();\n", 'a.mjs')).toEqual([]);
  });
  it('net._setSimultaneousAccepts', () => {
    expect(of('NX-R023', "import net from 'net';\nnet._setSimultaneousAccepts(false);\n", 'a.mjs')).toEqual(['NX-R023:SAFE']);
    expect(of('NX-R023', "import net from 'net';\nnet.connect(1);\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R002 tls.SecurePair (DEP0043) is also removed in Node 24', () => {
  it('flags the class as well as createSecurePair', () => {
    expect(of('NX-R002', "import tls from 'tls';\nnew tls.SecurePair(ctx);\n", 'a.mjs')).toEqual(['NX-R002:SAFE']);
    expect(of('NX-R002', "import { SecurePair } from 'tls';\n", 'a.mjs')).toEqual(['NX-R002:SAFE']);
    expect(of('NX-R002', "import tls from 'tls';\ntls.createSecureContext({});\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R024 crypto.DEFAULT_ENCODING and crypto.constants.ALPN_ENABLED (removed in Node 20)', () => {
  it('flags both, through a namespace, a named import and destructuring', () => {
    expect(of('NX-R024', "import crypto from 'crypto';\nuse(crypto.DEFAULT_ENCODING);\nuse(crypto.constants.ALPN_ENABLED);\n", 'a.mjs')).toEqual(['NX-R024:SAFE', 'NX-R024:SAFE']);
    expect(of('NX-R024', "const { constants } = require('crypto');\nuse(constants.ALPN_ENABLED);\n")).toEqual(['NX-R024:SAFE']);
    expect(of('NX-R024', "const { DEFAULT_ENCODING } = require('crypto');\n")).toEqual(['NX-R024:SAFE']);
  });
  it('NEGATIVE: other constants and a local crypto object', () => {
    expect(of('NX-R024', "import crypto from 'crypto';\nuse(crypto.constants.RSA_PKCS1_OAEP_PADDING);\nuse(crypto.constants.defaultCoreCipherList);\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R024', "const crypto = { constants: { ALPN_ENABLED: 1 } };\nuse(crypto.constants.ALPN_ENABLED);\n")).toEqual([]);
  });
});

describe('NX-R025 process.config assignment (DEP0150)', () => {
  it('assignment to process.config is SAFE, to a property is REVIEW', () => {
    expect(of('NX-R025', "process.config = {};\n")).toEqual(['NX-R025:SAFE']);
    expect(of('NX-R025', "process.config.variables.v8_enable_i18n_support = 0;\n")).toEqual(['NX-R025:REVIEW']);
  });
  it('NEGATIVE: reading it, a local process object, another process member', () => {
    expect(of('NX-R025', "use(process.config.variables);\nprocess.env.X = '1';\n")).toEqual([]);
    expect(of('NX-R025', 'const process = { config: {} };\nprocess.config = {};\n')).toEqual([]);
  });
});

describe('NX-R026 the multipleResolves event (DEP0160)', () => {
  it('process.on / once / addListener with the literal event name', () => {
    expect(of('NX-R026', "process.on('multipleResolves', h);\nprocess.once('multipleResolves', h);\nprocess.addListener('multipleResolves', h);\n")).toEqual(['NX-R026:SAFE', 'NX-R026:SAFE', 'NX-R026:SAFE']);
  });
  it('NEGATIVE: other events, a variable event name, another emitter', () => {
    expect(of('NX-R026', "process.on('unhandledRejection', h);\nprocess.on(evt, h);\nemitter.on('multipleResolves', h);\nconst process = { on() {} };\n")).toEqual([]);
    expect(of('NX-R026', "const process = { on() {} };\nprocess.on('multipleResolves', h);\n")).toEqual([]);
  });
});

describe('NX-R027 internal modules and NX-R028 punycode', () => {
  it('_stream_*, _tls_*, _http_* by import and require', () => {
    expect(of('NX-R027', "import r from 'node:_stream_readable';\n", 'a.mjs')).toEqual(['NX-R027:SAFE']);
    expect(of('NX-R027', "const t = require('_tls_wrap');\n")).toEqual(['NX-R027:REVIEW']);
    expect(of('NX-R027', "const a = require('node:_http_agent');\n")).toEqual(['NX-R027:SAFE']);
  });
  it('NEGATIVE: the public stream module and a relative file of the same name', () => {
    expect(of('NX-R027', "import { Readable } from 'stream';\nconst x = require('./_stream_readable');\n", 'a.mjs')).toEqual([]);
  });
  it('punycode: node: prefix is SAFE, a bare name is REVIEW (it can be the npm package)', () => {
    expect(of('NX-R028', "import punycode from 'node:punycode';\n", 'a.mjs')).toEqual(['NX-R028:SAFE']);
    expect(of('NX-R028', "const p = require('punycode');\n")).toEqual(['NX-R028:REVIEW']);
  });
  it('NEGATIVE: the userland form with a trailing slash and a relative file', () => {
    expect(of('NX-R028', "const p = require('punycode/');\nconst q = require('./punycode');\n")).toEqual([]);
  });
});

describe('NX-R029 crypto.fips, NX-R030 new Hash/Hmac/Stats, NX-R031 zlib classes without new', () => {
  it('crypto.fips', () => {
    expect(of('NX-R029', "import crypto from 'crypto';\nif (crypto.fips) {}\ncrypto.fips = 1;\n", 'a.mjs')).toEqual(['NX-R029:SAFE', 'NX-R029:SAFE']);
    expect(of('NX-R029', "import crypto from 'crypto';\ncrypto.getFips();\n", 'a.mjs')).toEqual([]);
  });
  it('new crypto.Hash, new Hmac and new fs.Stats, not createHash and not a call without new', () => {
    expect(of('NX-R030', "import crypto from 'crypto';\nimport fs from 'fs';\nnew crypto.Hash('sha1');\nnew crypto.Hmac('sha1', k);\nnew fs.Stats();\n", 'a.mjs')).toEqual(['NX-R030:SAFE', 'NX-R030:SAFE', 'NX-R030:SAFE']);
    expect(of('NX-R030', "import crypto from 'crypto';\ncrypto.createHash('sha1');\nclass Stats {}\nnew Stats();\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R030', "const { Stats } = require('./mine');\nnew Stats();\n")).toEqual([]);
  });
  it('zlib classes and REPLServer called without new', () => {
    expect(of('NX-R031', "import zlib from 'zlib';\nzlib.Gzip();\nzlib.BrotliCompress({});\n", 'a.mjs')).toEqual(['NX-R031:SAFE', 'NX-R031:SAFE']);
    expect(of('NX-R031', "import { Inflate } from 'zlib';\nInflate();\n", 'a.mjs')).toEqual(['NX-R031:SAFE']);
    expect(of('NX-R031', "import repl from 'repl';\nrepl.REPLServer({});\n", 'a.mjs')).toEqual(['NX-R031:SAFE']);
  });
  it('NEGATIVE: with new, createGzip, and a local Gzip function', () => {
    expect(of('NX-R031', "import zlib from 'zlib';\nnew zlib.Gzip();\nzlib.createGzip();\nconst Gzip = () => 1;\nGzip();\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R032 dns.lookup option coercion (DEP0153)', () => {
  it.each([
    "dns.lookup('h', { all: 'true' }, cb);",
    "dns.lookup('h', { verbatim: 1 }, cb);",
    "dns.lookup('h', { family: '4' }, cb);",
    "dns.lookup('h', { family: 5 }, cb);",
    "dns.lookup('h', { hints: 'x' }, cb);",
    "dns.promises.lookup('h', { all: 0 });",
  ])('hits %s', (call) => {
    expect(of('NX-R032', `import dns from 'dns';\n${call}\n`, 'a.mjs')).toEqual(['NX-R032:SAFE']);
  });
  it('NEGATIVE: the documented value types, option variables, callbacks, other dns functions', () => {
    const pre = "import dns from 'dns';\n";
    for (const call of ["dns.lookup('h', { all: true }, cb);", "dns.lookup('h', { family: 4 }, cb);", "dns.lookup('h', { family: 'IPv6' }, cb);", "dns.lookup('h', { hints: dns.ADDRCONFIG | dns.V4MAPPED }, cb);", "dns.lookup('h', opts, cb);", "dns.lookup('h', cb);", "dns.resolve4('h', { all: 'x' }, cb);", "dns.lookup('h', { verbatim: false }, cb);"]) {
      expect(of('NX-R032', pre + call + '\n', 'a.mjs'), call).toEqual([]);
    }
  });
});

describe('NX-R033 dns resolution order and localhost clients (KB-049)', () => {
  it('dns.lookup without verbatim or order, with and without an options object', () => {
    expect(of('NX-R033', "import dns from 'dns';\ndns.lookup('h', cb);\ndns.lookup('h', { all: true }, cb);\n", 'a.mjs')).toEqual(['NX-R033:REVIEW', 'NX-R033:REVIEW']);
    expect(of('NX-R033', "import { lookup } from 'dns/promises';\nawait lookup('h');\n", 'a.mjs')).toEqual(['NX-R033:REVIEW']);
  });
  it('connect and request calls to the literal host localhost', () => {
    expect(of('NX-R033', "import net from 'net';\nimport http from 'http';\nnet.connect(80, 'localhost');\nhttp.get('http://localhost:3000/x', cb);\nhttp.request({ host: 'localhost', port: 1 }, cb);\n", 'a.mjs')).toEqual(['NX-R033:REVIEW', 'NX-R033:REVIEW', 'NX-R033:REVIEW']);
  });
  it('NEGATIVE: order set explicitly, one family, an IP literal, localhost.example.com, a variable host', () => {
    const pre = "import dns from 'dns';\nimport net from 'net';\nimport http from 'http';\n";
    for (const call of ["dns.lookup('h', { verbatim: true }, cb);", "dns.lookup('h', { order: 'ipv4first' }, cb);", "dns.lookup('h', { family: 4 }, cb);", "net.connect(80, '127.0.0.1');", "http.get('http://localhost.example.com/', cb);", 'net.connect(80, host);', "http.get({ host: 'localhost', lookup: myLookup }, cb);"]) {
      expect(of('NX-R033', pre + call + '\n', 'a.mjs'), call).toEqual([]);
    }
  });
});

describe('NX-R003 corrections: url.resolve and url.format(string) (DEP0169)', () => {
  it('url.resolve is reported', () => {
    expect(of('NX-R003', "import url from 'url';\nurl.resolve(a, b);\n", 'a.mjs')).toEqual(['NX-R003:SAFE']);
  });
  it('url.format with a string is SAFE, with an unknown value REVIEW', () => {
    expect(of('NX-R003', "import url from 'url';\nurl.format('http://x/');\nurl.format(`http://${h}/`);\n", 'a.mjs')).toEqual(['NX-R003:SAFE', 'NX-R003:SAFE']);
    expect(of('NX-R003', "import url from 'url';\nurl.format(thing);\n", 'a.mjs')).toEqual(['NX-R003:REVIEW']);
  });
  it('NEGATIVE: url.format(object literal), url.format(new URL(...)), url.format(URL, options), an object variable', () => {
    expect(of('NX-R003', "import url from 'url';\nurl.format({ protocol: 'http', host: 'x' });\nurl.format(new URL('http://x'));\nurl.format(u, { fragment: false });\nconst o = { protocol: 'http', host: 'x' };\nurl.format(o);\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R035 OpenSSL 3 legacy algorithms and short keys', () => {
  it.each([
    "crypto.createHash('md4');",
    "crypto.createHash('MD4');",
    "crypto.createHmac('whirlpool', k);",
    "crypto.createCipheriv('rc4', k, iv);",
    "crypto.createCipheriv('bf-cbc', k, iv);",
    "crypto.createDecipheriv('des-cbc', k, iv);",
    "crypto.createCipheriv('cast5-cbc', k, iv);",
    "crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });",
    "crypto.createDiffieHellman(512);",
  ])('hits %s', (call) => {
    expect(of('NX-R035', `import crypto from 'crypto';\n${call}\n`, 'a.mjs')).toEqual(['NX-R035:SAFE']);
  });
  it('NEGATIVE: supported algorithms, 3DES, 2048-bit keys, algorithm taken from a variable', () => {
    const pre = "import crypto from 'crypto';\n";
    for (const call of ["crypto.createHash('sha256');", "crypto.createHash('md5');", "crypto.createHash('ripemd160');", "crypto.createCipheriv('aes-256-gcm', k, iv);", "crypto.createCipheriv('des-ede3-cbc', k, iv);", "crypto.createCipheriv('des3', k, iv);", "crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });", "crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });", 'crypto.createHash(alg);', 'crypto.createDiffieHellman(2048);']) {
      expect(of('NX-R035', pre + call + '\n', 'a.mjs'), call).toEqual([]);
    }
    expect(of('NX-R035', "const crypto = { createHash() {} };\ncrypto.createHash('md4');\n")).toEqual([]);
  });
});

describe('NX-R036 AsyncLocalStorage and async_hooks (AsyncContextFrame in Node 24)', () => {
  it('named import, namespace member, require, createHook', () => {
    expect(of('NX-R036', "import { AsyncLocalStorage } from 'node:async_hooks';\nnew AsyncLocalStorage();\n", 'a.mjs')).toEqual(['NX-R036:SAFE']); // the import specifier; the later use is the same binding
    expect(of('NX-R036', "const ah = require('async_hooks');\nah.createHook({});\nnew ah.AsyncLocalStorage();\n")).toEqual(['NX-R036:SAFE', 'NX-R036:SAFE']);
  });
  it('NEGATIVE: unrelated names and a local class', () => {
    expect(of('NX-R036', "class AsyncLocalStorage {}\nnew AsyncLocalStorage();\nimport x from './async_hooks.js';\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R037 process.exit and process.exitCode non-integer values (DEP0164)', () => {
  it.each(['process.exit(true);', 'process.exit(1.5);', "process.exit('abc');", 'process.exit({});', 'process.exitCode = false;', "process.exitCode = 'x';", 'process.exitCode = 2.5;'])('hits %s', (stmt) => {
    expect(of('NX-R037', stmt + '\n')).toEqual(['NX-R037:REVIEW']);
  });
  it('NEGATIVE: integers, integer strings, no argument, variables, a local process', () => {
    expect(of('NX-R037', "process.exit(1);\nprocess.exit('2');\nprocess.exit();\nprocess.exit(code);\nprocess.exitCode = 1;\nprocess.exitCode = code;\nprocess.exit(null);\n")).toEqual([]);
    expect(of('NX-R037', 'const process = { exit() {} };\nprocess.exit(true);\n')).toEqual([]);
  });
});

describe('NX-R038 v8.serialize and v8.deserialize', () => {
  it('flags both', () => {
    expect(of('NX-R038', "import v8 from 'v8';\nv8.serialize(x);\nv8.deserialize(b);\n", 'a.mjs')).toEqual(['NX-R038:SAFE', 'NX-R038:SAFE']);
  });
  it('NEGATIVE: other v8 functions and a local v8 object', () => {
    expect(of('NX-R038', "import v8 from 'v8';\nv8.getHeapStatistics();\nconst w = { serialize() {} };\nw.serialize();\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R039 AES-GCM decipher without authTagLength (DEP0182)', () => {
  it('gcm without options or without authTagLength', () => {
    expect(of('NX-R039', "import crypto from 'crypto';\ncrypto.createDecipheriv('aes-256-gcm', k, iv);\ncrypto.createDecipheriv('aes-128-gcm', k, iv, {});\n", 'a.mjs')).toEqual(['NX-R039:REVIEW', 'NX-R039:REVIEW']);
  });
  it('NEGATIVE: authTagLength given, other modes, createCipheriv, a dynamic algorithm', () => {
    expect(of('NX-R039', "import crypto from 'crypto';\ncrypto.createDecipheriv('aes-256-gcm', k, iv, { authTagLength: 16 });\ncrypto.createDecipheriv('aes-256-cbc', k, iv);\ncrypto.createCipheriv('aes-256-gcm', k, iv);\ncrypto.createDecipheriv(alg, k, iv);\n", 'a.mjs')).toEqual([]);
  });
  it('options passed as a variable are UNPROVEN', () => {
    expect(unproven("import crypto from 'crypto';\ncrypto.createDecipheriv('aes-256-gcm', k, iv, opts);\n", 'a.mjs')).toEqual(['unknown-arguments']);
  });
});

describe('NX-R040 privateDecrypt with RSA_PKCS1_PADDING', () => {
  it('padding named in the options object', () => {
    expect(of('NX-R040', "import crypto from 'crypto';\ncrypto.privateDecrypt({ key, padding: crypto.constants.RSA_PKCS1_PADDING }, buf);\n", 'a.mjs')).toEqual(['NX-R040:SAFE']);
    expect(of('NX-R040', "import crypto, { constants } from 'crypto';\ncrypto.privateDecrypt({ key, padding: constants.RSA_PKCS1_PADDING }, buf);\n", 'a.mjs')).toEqual(['NX-R040:SAFE']);
  });
  it('NEGATIVE: OAEP, no padding option, a PEM string, publicEncrypt', () => {
    expect(of('NX-R040', "import crypto from 'crypto';\ncrypto.privateDecrypt({ key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, buf);\ncrypto.privateDecrypt(key, buf);\ncrypto.publicEncrypt({ key, padding: crypto.constants.RSA_PKCS1_PADDING }, buf);\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R041 removed error codes compared with .code', () => {
  it('equality and switch', () => {
    expect(of('NX-R041', "if (err.code === 'ERR_INVALID_CALLBACK') {}\nif ('ERR_CRYPTO_SCRYPT_INVALID_PARAMETER' !== e.code) {}\n")).toEqual(['NX-R041:SAFE', 'NX-R041:SAFE']);
    expect(of('NX-R041', "switch (e.code) {\n  case 'ERR_REQUIRE_ESM':\n    break;\n  case 'ERR_TLS_PSK_SET_IDENTIY_HINT_FAILED':\n    break;\n}\n")).toEqual(['NX-R041:SAFE', 'NX-R041:SAFE']);
  });
  it('NEGATIVE: current codes, the string elsewhere, comparison with something that is not .code', () => {
    expect(of('NX-R041', "if (err.code === 'ERR_INVALID_ARG_TYPE') {}\nconst s = 'ERR_INVALID_CALLBACK';\nif (name === 'ERR_INVALID_CALLBACK') {}\nswitch (kind) { case 'ERR_REQUIRE_ESM': break; }\n")).toEqual([]);
  });
});

describe('NX-R042 TLS options that interact with OpenSSL 3.5', () => {
  it('minVersion TLSv1, SECLEVEL ciphers, minDHSize, dhparam, secureOptions', () => {
    const pre = "import tls from 'tls';\nimport https from 'https';\n";
    expect(of('NX-R042', pre + "tls.connect({ host: h, minVersion: 'TLSv1' });\n", 'a.mjs')).toEqual(['NX-R042:REVIEW']);
    expect(of('NX-R042', pre + "https.createServer({ ciphers: 'DEFAULT:@SECLEVEL=0' }, h);\n", 'a.mjs')).toEqual(['NX-R042:REVIEW']);
    expect(of('NX-R042', pre + "tls.createSecureContext({ dhparam: d });\nnew https.Agent({ secureOptions: 1 });\n", 'a.mjs')).toEqual(['NX-R042:REVIEW', 'NX-R042:REVIEW']);
  });
  it('NEGATIVE: modern minVersion, plain options, a local tls', () => {
    expect(of('NX-R042', "import tls from 'tls';\ntls.connect({ host: h, minVersion: 'TLSv1.2' });\ntls.connect({ host: h });\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R042', "const tls = { connect() {} };\ntls.connect({ minVersion: 'TLSv1' });\n")).toEqual([]);
  });
});

describe('NX-R043 async stream implementation methods (DEP0157)', () => {
  it('async _read, _write, _final and others on a class that extends a stream class', () => {
    expect(of('NX-R043', "import { Readable } from 'stream';\nclass R extends Readable {\n  async _read(n) {}\n}\n", 'a.mjs')).toEqual(['NX-R043:REVIEW']);
    expect(of('NX-R043', "const stream = require('stream');\nclass W extends stream.Writable {\n  async _write(c, e, cb) {}\n  async _final(cb) {}\n}\n")).toEqual(['NX-R043:REVIEW', 'NX-R043:REVIEW']);
  });
  it('NEGATIVE: callback methods, other async methods, a class that is not a stream, a local Readable', () => {
    expect(of('NX-R043', "import { Readable } from 'stream';\nclass R extends Readable {\n  _read(n) {}\n  async load() {}\n}\nclass Q {\n  async _read() {}\n}\n", 'a.mjs')).toEqual([]);
    expect(of('NX-R043', "class Readable {}\nclass R extends Readable {\n  async _read() {}\n}\n")).toEqual([]);
  });
});

describe('NX-R048 module.register (DEP0205)', () => {
  it('named import and namespace call', () => {
    expect(of('NX-R048', "import { register } from 'node:module';\nregister('./hooks.mjs', import.meta.url);\n", 'a.mjs')).toEqual(['NX-R048:SAFE']);
    expect(of('NX-R048', "import module from 'node:module';\nmodule.register('./h.mjs');\n", 'a.mjs')).toEqual(['NX-R048:SAFE']);
  });
  it('NEGATIVE: createRequire and an unrelated register function', () => {
    expect(of('NX-R048', "import { createRequire } from 'module';\ncreateRequire(f);\nconst registry = { register() {} };\nregistry.register();\n", 'a.mjs')).toEqual([]);
  });
});

describe('NX-R013 six process bindings are must-fix in Node 24', () => {
  it.each(['async_wrap', 'crypto', 'http_parser', 'signal_wrap', 'url', 'v8'])('process.binding(%s)', (name) => {
    expect(sev('NX-R013', `process.binding('${name}');\n`)).toEqual(['must-fix']);
    expect(of('NX-R013', `process.binding('${name}');\n`)).toEqual(['NX-R013:SAFE']);
  });
  it('other names and a dynamic name keep REVIEW and verify (the old behaviour)', () => {
    expect(of('NX-R013', "process.binding('fs');\nprocess.binding(name);\n")).toEqual(['NX-R013:REVIEW', 'NX-R013:REVIEW']);
    expect(sev('NX-R013', "process.binding('fs');\n")).toEqual(['verify']);
  });
});

describe('NX-R011 _headerNames', () => {
  it('is reported next to _headers, as UNPROVEN', () => {
    expect(of('NX-R011', 'use(res._headers);\nuse(res._headerNames);\n')).toEqual(['NX-R011:UNPROVEN', 'NX-R011:UNPROVEN']);
    expect(of('NX-R011', 'use(res.getHeaders());\nuse(res.headerNames);\n')).toEqual([]);
  });
});

describe('NX-R034 unhandled rejection patterns', () => {
  it('a then() with one argument whose result is dropped, an async executor, an async listener', () => {
    expect(of('NX-R034', "doWork().then(ok);\n")).toEqual(['NX-R034:REVIEW']);
    expect(of('NX-R034', "void doWork().then((r) => use(r));\n")).toEqual(['NX-R034:REVIEW']);
    expect(of('NX-R034', "new Promise(async (resolve) => { resolve(await f()); });\n")).toEqual(['NX-R034:REVIEW']);
    expect(of('NX-R034', "emitter.on('x', async () => { await f(); });\n")).toEqual(['NX-R034:UNPROVEN']);
  });
  it('NEGATIVE: handled, returned, awaited, a two-argument then, a plain executor, a sync listener', () => {
    expect(of('NX-R034', "doWork().then(ok).catch(fail);\ndoWork().then(ok, fail);\nasync function f() { return g().then(ok); }\nasync function h() { await g().then(ok); }\nconst p = g().then(ok);\nnew Promise((resolve) => resolve(1));\nemitter.on('x', () => 1);\n")).toEqual([]);
  });
});

describe('configuration rules (text scan)', () => {
  describe('NX-R044 removed and renamed flags', () => {
    it.each([
      ['--experimental-specifier-resolution=node', 'requires-testing'],
      ['--no-experimental-fetch', 'requires-testing'],
      ['--no-experimental-global-customevent', 'requires-testing'],
      ['--no-experimental-global-webcrypto', 'requires-testing'],
      ['--trace-atomics-wait', 'requires-testing'],
      ['--experimental-permission', 'requires-testing'],
      ['--experimental-transform-types', 'recommended'],
      ['--loader ts-node/esm', 'requires-testing'],
      ['--experimental-loader=./h.mjs', 'requires-testing'],
    ])('package.json script with %s', (flag, severity) => {
      const f = cfg('NX-R044', 'package.json', `{\n  "scripts": {\n    "start": "node ${flag} app.js"\n  }\n}\n`);
      expect(f.map((x) => [x.line, x.severity, x.confidence])).toEqual([[3, severity, 'SAFE']]);
    });
    it('finds the flag in a Dockerfile CMD, a systemd unit, a PM2 file, a workflow and a shell script, by line', () => {
      expect(cfg('NX-R044', 'Dockerfile', 'FROM node:24\nCMD ["node", "--trace-atomics-wait", "a.js"]\n').map((x) => x.line)).toEqual([2]);
      expect(cfg('NX-R044', 'deploy/app.service', '[Service]\nExecStart=/usr/bin/node --no-experimental-fetch /srv/a.js\n').map((x) => x.line)).toEqual([2]);
      expect(cfg('NX-R044', 'ecosystem.config.js', "module.exports = { apps: [{ name: 'a', node_args: '--experimental-permission' }] };\n").map((x) => x.line)).toEqual([1]);
      expect(cfg('NX-R044', '.github/workflows/ci.yml', 'jobs:\n  t:\n    steps:\n      - run: node --loader x a.js\n').map((x) => x.line)).toEqual([4]);
      expect(cfg('NX-R044', 'scripts/start.sh', '#!/bin/sh\nexec node --trace-atomics-wait a.js\n').map((x) => x.line)).toEqual([2]);
    });
    it('NEGATIVE: a comment, a longer flag name, a flag that is still valid, a prose mention without dashes', () => {
      expect(cfg('NX-R044', 'Dockerfile', 'FROM node:24\n# CMD node --trace-atomics-wait a.js\nCMD ["node", "--trace-warnings", "a.js"]\n')).toEqual([]);
      expect(cfg('NX-R044', 'scripts/a.sh', 'node --loaders-list\nnode --loader-options\n')).toEqual([]);
      expect(cfg('NX-R044', 'package.json', '{ "description": "trace atomics wait is gone", "scripts": { "start": "node --permission a.js" } }\n')).toEqual([]);
    });
    it('never contains the matching text of the file', () => {
      const f = cfg('NX-R044', 'package.json', '{ "scripts": { "x": "SECRET=abc123 node --trace-atomics-wait a.js" } }\n');
      expect(JSON.stringify(f)).not.toContain('abc123');
      expect(Object.keys(f[0]).sort()).toEqual(['confidence', 'file', 'line', 'message', 'ruleId', 'severity']);
    });
  });

  describe('NX-R045 OpenSSL and TLS flags', () => {
    it.each(['--openssl-legacy-provider', '--openssl-config=/etc/o.cnf', '--tls-min-v1.0', '--tls-min-v1.1', '--tls-cipher-list=ALL'])('flags %s in a start script', (flag) => {
      expect(cfg('NX-R045', 'package.json', `{ "scripts": { "build": "NODE_OPTIONS=${flag} webpack" } }\n`)).toHaveLength(1);
    });
    it('NEGATIVE: --tls-min-v1.2 and --tls-max-v1.3 are not reported', () => {
      expect(cfg('NX-R045', 'Dockerfile', 'FROM node:24\nCMD ["node", "--tls-min-v1.2", "--tls-max-v1.3", "a.js"]\n')).toEqual([]);
    });
  });

  describe('NX-R034 --unhandled-rejections', () => {
    it('is reported when set explicitly', () => {
      expect(cfg('NX-R034', 'Procfile', 'web: node --unhandled-rejections=warn server.js\n')).toHaveLength(1);
      expect(cfg('NX-R034', 'Procfile', 'web: node server.js\n')).toEqual([]);
    });
  });

  describe('NX-R046 package.json exports and imports', () => {
    it('a trailing slash key is must-fix, a double slash target is requires-testing', () => {
      const pkg = '{\n  "name": "x",\n  "exports": {\n    "./lib/": "./lib/",\n    "./a": ".//a.js"\n  },\n  "imports": { "#u/": "./u/" }\n}\n';
      expect(cfg('NX-R046', 'package.json', pkg).map((x) => [x.line, x.severity])).toEqual([[4, 'must-fix'], [5, 'requires-testing'], [7, 'must-fix']]);
    });
    it('NEGATIVE: pattern exports, condition keys, a normal main', () => {
      const pkg = '{ "main": "index.js", "exports": { ".": { "import": "./a.mjs", "default": "./a.cjs" }, "./features/*": "./features/*.js" } }\n';
      expect(cfg('NX-R046', 'package.json', pkg, (rel) => rel === 'index.js')).toEqual([]);
    });
    it('a main that does not exist while index.js does is reported (DEP0128), a missing main alone is not', () => {
      const pkg = '{\n  "main": "lib/start.js"\n}\n';
      expect(cfg('NX-R046', 'package.json', pkg, (rel) => rel === 'index.js').map((x) => [x.line, x.severity])).toEqual([[2, 'requires-testing']]);
      expect(cfg('NX-R046', 'package.json', pkg, () => false)).toEqual([]);
      expect(cfg('NX-R046', 'pkg/package.json', pkg, (rel) => rel === 'pkg/index.js')).toHaveLength(1);
      expect(cfg('NX-R046', 'package.json', pkg, (rel) => rel === 'lib/start.js' || rel === 'index.js')).toEqual([]);
    });
    it('invalid JSON is ignored by this rule', () => {
      expect(cfg('NX-R046', 'package.json', '{ not json')).toEqual([]);
    });
  });

  describe('NX-R047 base images and CI runners', () => {
    it('centos:7 and amazonlinux:2 are must-fix (glibc), alpine is requires-testing, floating node tags are recommended', () => {
      const rows: Array<[string, string]> = [
        ['FROM centos:7', 'must-fix'], ['FROM amazonlinux:2', 'must-fix'], ['FROM --platform=linux/amd64 registry.corp/base/centos:7.9.2009 AS base', 'must-fix'],
        ['FROM node:24-alpine', 'requires-testing'], ['FROM alpine:3.20', 'requires-testing'],
        ['FROM node:lts', 'recommended'], ['FROM node:latest', 'recommended'], ['FROM node', 'recommended'],
      ];
      for (const [line, severity] of rows) expect(cfg('NX-R047', 'Dockerfile', `${line}\n`).map((x) => x.severity), line).toEqual([severity]);
    });
    it('NEGATIVE: pinned or digest-pinned Node images, Debian images, variables, scratch, a build stage name', () => {
      for (const line of ['FROM node:24.1.0-slim', 'FROM node:24-bookworm', 'FROM node:lts@sha256:abc', 'FROM debian:bookworm', 'FROM $BASE', 'FROM scratch', 'FROM centos:8']) {
        expect(cfg('NX-R047', 'Dockerfile', `${line}\n`), line).toEqual([]);
      }
      expect(cfg('NX-R047', 'Dockerfile', 'FROM node:24-slim AS build\nFROM build AS test\n')).toEqual([]);
      expect(cfg('NX-R047', 'Dockerfile', '# FROM centos:7\nFROM node:24-slim\n')).toEqual([]);
    });
    it('one finding per FROM line, with the line number', () => {
      expect(cfg('NX-R047', 'Dockerfile.prod', 'ARG X=1\nFROM node:24-alpine AS a\nRUN echo hi\nFROM centos:7\n').map((x) => [x.line, x.severity])).toEqual([[2, 'requires-testing'], [4, 'must-fix']]);
    });
    it('CI: 32-bit Windows, armv7 and old macOS runners', () => {
      const wf = 'jobs:\n  t:\n    runs-on: macos-12\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          architecture: x86\n';
      expect(cfg('NX-R047', '.github/workflows/ci.yml', wf).map((x) => [x.line, x.severity])).toEqual([[3, 'requires-testing'], [7, 'must-fix']]);
      expect(cfg('NX-R047', 'docker-compose.yml', 'services:\n  a:\n    platform: linux/arm/v7\n').map((x) => x.severity)).toEqual(['must-fix']);
    });
    it('NEGATIVE: current runners and architectures', () => {
      expect(cfg('NX-R047', '.github/workflows/ci.yml', 'jobs:\n  t:\n    runs-on: macos-14\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          architecture: x64\n')).toEqual([]);
    });
  });
});

describe('T27 rule table and knowledge base links', () => {
  const kb = loadKnowledgeBase();
  it('every new rule has the required metadata, an official source and at least one limitation', () => {
    for (const r of ALL_RULES.filter((x) => Number(x.id.slice(4)) >= 16)) {
      expect(r.message.length, r.id).toBeGreaterThan(40);
      expect(r.source, r.id).toMatch(/^https:\/\/(nodejs\.org|github\.com\/nodejs)\//);
      expect(r.limitations.length, r.id).toBeGreaterThan(0);
      expect(['must-fix', 'requires-testing', 'verify', 'recommended']).toContain(r.severity);
      expect(Number.isInteger(r.sinceMajor), r.id).toBe(true);
    }
  });
  // T38 extended the table to NX-R060, T51 to NX-R063, and M034 to NX-R065.
  it('rule ids are unique and contiguous from NX-R001 to NX-R065', () => {
    const ids = ALL_RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(Array.from({ length: 65 }, (_, i) => `NX-R${String(i + 1).padStart(3, '0')}`));
  });
  // T38: a rule whose only entries are second-hand (NX-R052, NX-R053, NX-R058: no executed or official evidence in the catalogue) is allowed,
  // but only when its own limitations say "Second-hand", so the gap is never silent.
  it('every rule from NX-R016 on is named by a knowledge-base entry whose evidence is verified, except rules that say in their limitations that they are second-hand', () => {
    for (const r of ALL_RULES.filter((x) => Number(x.id.slice(4)) >= 16)) {
      const entries = kb.entries.filter((e) => e.detectRuleIds.includes(r.id));
      expect(entries.length, r.id).toBeGreaterThan(0);
      if (!entries.some((e) => e.evidence === 'verified')) expect(r.limitations.join(' '), r.id).toMatch(/Second-hand/);
    }
  });
  it('a rule based on second-hand algorithm lists says so', () => {
    expect(ALL_RULES.find((r) => r.id === 'NX-R035')!.limitations.join(' ')).toMatch(/second-hand/);
  });
});
