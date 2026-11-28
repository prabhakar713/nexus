/**
 * T34 lookalikes: code with the right NAME that is not the Node.js API. Merged into LOOKALIKES in test/recipe-harness.ts
 * (`...LOOKALIKES_T34`, listed in HANDOFF). Each must produce no SAFE site and stay byte-identical (REVIEW and UNPROVEN sites are allowed).
 */
export const LOOKALIKES_T34: Record<string, Array<{ name: string; file: string; source: string }>> = {
  'nexus.util-is-types': [
    { name: 'moment.isDate', file: 'a.js', source: "const moment = require('moment');\nmoment.isDate(x);\n" },
    { name: 'util.types.isDate already', file: 'a.js', source: "const util = require('util');\nutil.types.isDate(x);\nutil.types.isRegExp(y);\n" },
    { name: 'local object named util', file: 'a.js', source: 'const util = { isDate: (x) => true };\nutil.isDate(1);\n' },
    { name: 'parameter named util', file: 'a.js', source: 'function f(util, x) { return util.isRegExp(x); }\n' },
    { name: 'another module imported as util', file: 'a.mjs', source: "import util from './my-util.js';\nutil.isDate(1);\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// util.isDate(x)\nconst s = 'util.isRegExp(x)';\n" },
  ],
  'nexus.dirent-path': [
    { name: 'Express request', file: 'a.js', source: 'function h(req, res) { return req.path + res.path; }\n' },
    { name: 'fs-extra', file: 'a.js', source: "const fse = require('fs-extra');\nfor (const d of fse.readdirSync(dir, { withFileTypes: true })) d.path;\n" },
    { name: 'readdir without withFileTypes returns strings', file: 'a.js', source: "const fs = require('fs');\nfor (const d of fs.readdirSync(dir)) { d.path; }\n" },
    { name: 'withFileTypes false', file: 'a.js', source: "const fs = require('fs');\nfor (const d of fs.readdirSync(dir, { withFileTypes: false })) { d.path; }\n" },
    { name: 'local object named fs', file: 'a.js', source: "const fs = { readdirSync() { return []; } };\nfor (const d of fs.readdirSync(dir, { withFileTypes: true })) { d.path; }\n" },
    { name: 'a function parameter is not proven', file: 'a.js', source: 'function f(entries) { for (const d of entries) { use(d.path); } }\n' },
    { name: 'text in a string', file: 'a.js', source: "const s = 'for (const d of fs.readdirSync(x, { withFileTypes: true })) d.path';\n" },
  ],
  'nexus.buffer-ctor-literal': [
    { name: 'function Buffer declared in the file', file: 'a.js', source: 'function Buffer(x) { this.x = x; }\nnew Buffer(3);\nnew Buffer(\'a\');\n' },
    { name: 'safe-buffer', file: 'a.js', source: "const { Buffer } = require('safe-buffer');\nnew Buffer('a');\n" },
    { name: 'Buffer imported from another module', file: 'a.mjs', source: "import { Buffer } from 'safe-buffer';\nnew Buffer(8);\n" },
    { name: 'class Buffer declared in the file', file: 'a.js', source: 'class Buffer {}\nBuffer([1, 2]);\n' },
    { name: 'Buffer.from already', file: 'a.js', source: "const b = Buffer.from('x');\nconst c = Buffer.alloc(4);\n" },
    { name: 'parameter named Buffer', file: 'a.js', source: "function f(Buffer) { return new Buffer('a'); }\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// new Buffer('a')\nconst s = 'new Buffer(16)';\n" },
  ],
  'nexus.fs-truncate-fd': [
    { name: 'local fs object', file: 'a.js', source: 'const fs = { truncateSync() {} };\nfs.truncateSync(3, 0);\n' },
    { name: 'path argument', file: 'a.js', source: "const fs = require('fs');\nfs.truncateSync('/tmp/a.log', 0);\nfs.truncate(file, 0, cb);\n" },
    { name: 'fs.promises.truncate takes a path', file: 'a.mjs', source: "import fs from 'node:fs';\nawait fs.promises.truncate(3, 0);\n" },
    { name: 'parameter named fs', file: 'a.js', source: 'function f(fs) { return fs.truncateSync(3, 0); }\n' },
    { name: 'fs-extra', file: 'a.js', source: "const fs = require('fs-extra');\nconst fd = fs.openSync(f, 'r+');\nfs.truncateSync(fd, 0);\n" },
    { name: 'ftruncate already', file: 'a.js', source: "const fs = require('fs');\nfs.ftruncateSync(3, 0);\n" },
  ],
  'nexus.dns-lookup-numeric-family': [
    { name: 'net.connect family', file: 'a.js', source: "const net = require('net');\nnet.connect({ host: 'a', port: 1, family: '4' });\n" },
    { name: 'local object named dns', file: 'a.js', source: "const dns = { lookup() {} };\ndns.lookup('a', { family: '4' }, cb);\n" },
    { name: 'IPv4 string is valid', file: 'a.js', source: "const dns = require('dns');\ndns.lookup(h, { family: 'IPv4' }, cb);\ndns.lookup(h, { family: 'IPv6' }, cb);\n" },
    { name: 'numeric family', file: 'a.js', source: "const dns = require('dns');\ndns.lookup(h, { family: 4 }, cb);\n" },
    { name: 'family from a variable', file: 'a.js', source: "const dns = require('dns');\ndns.lookup(h, { family: fam }, cb);\n" },
    { name: 'dns.resolve is another function', file: 'a.js', source: "const dns = require('dns');\ndns.resolve(h, { family: '4' }, cb);\n" },
    { name: 'text in a comment', file: 'a.js', source: "// dns.lookup(h, { family: '4' })\n" },
  ],
  'nexus.create-require-from-path': [
    { name: 'local object', file: 'a.js', source: 'const m = { createRequireFromPath() {} };\nm.createRequireFromPath(__filename);\n' },
    { name: 'createRequire already', file: 'a.js', source: "const Module = require('module');\nModule.createRequire(__filename);\n" },
    { name: 'parameter named Module', file: 'a.js', source: 'function f(Module) { return Module.createRequireFromPath(__filename); }\n' },
    { name: 'another module imported as Module', file: 'a.mjs', source: "import Module from './module.js';\nModule.createRequireFromPath('/srv/app/');\n" },
    { name: 'text in a string', file: 'a.js', source: "const s = 'Module.createRequireFromPath(__filename)';\n" },
  ],
};
