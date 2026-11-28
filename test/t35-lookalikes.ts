/**
 * T35 lookalikes: code that has the right NAME but is not the Node.js API (a shadowing local, a parameter, another module, text in a string or a comment).
 * Merged into LOOKALIKES in test/recipe-harness.ts (`...LOOKALIKES_T35`), so test/recipe-harness.test.ts runs every entry through the shared harness.
 */
export const LOOKALIKES_T35: Record<string, Array<{ name: string; file: string; source: string }>> = {
  'nexus.add-new-to-node-classes': [
    { name: 'local object named zlib', file: 'a.js', source: 'const zlib = { Gzip() {} };\nzlib.Gzip();\n' },
    { name: 'parameter named http', file: 'a.js', source: 'function f(http) { return http.Agent({ keepAlive: true }); }\n' },
    { name: 'another module imported as repl', file: 'a.mjs', source: "import repl from './my-repl.js';\nrepl.REPLServer();\n" },
    { name: 'factory functions and already new', file: 'a.js', source: "const zlib = require('zlib');\nconst http = require('http');\nzlib.createGzip();\nnew zlib.Gzip();\nnew http.Agent();\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// zlib.Gzip()\nconst s = 'http.Agent()';\n" },
  ],
  'nexus.crypto-hash-ctor': [
    { name: 'local object named crypto', file: 'a.js', source: "const crypto = { Hash: class {} };\nnew crypto.Hash('x');\n" },
    { name: 'parameter named crypto', file: 'a.js', source: "function f(crypto) { return new crypto.Hmac('a', 'k'); }\n" },
    { name: 'another module imported as crypto', file: 'a.mjs', source: "import crypto from './my-crypto.js';\nnew crypto.Hash('x');\n" },
    { name: 'createHash already', file: 'a.js', source: "require('crypto').createHash('sha256');\ncrypto.createHmac('sha256', 'k');\n" },
    { name: 'text in a string and a comment', file: 'a.js', source: "// new crypto.Hash('x')\nconst s = \"new crypto.Hmac('a', 'k')\";\n" },
  ],
  'nexus.rsa-pss-options': [
    { name: 'other library with the same method', file: 'a.js', source: "const k = require('keygen');\nk.generateKeyPairSync('rsa-pss', { hash: 'sha256' });\n" },
    { name: 'parameter named crypto', file: 'a.js', source: "function f(crypto) { return crypto.generateKeyPairSync('rsa-pss', { hash: 'sha256' }); }\n" },
    { name: 'another key type', file: 'a.js', source: "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa', { modulusLength: 2048, hash: 'x' });\ncrypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });\n" },
    { name: 'already the new names', file: 'a.js', source: "const crypto = require('crypto');\ncrypto.generateKeyPairSync('rsa-pss', { hashAlgorithm: 'sha256', mgf1HashAlgorithm: 'sha256' });\n" },
    { name: 'text in a string', file: 'a.js', source: "const s = \"crypto.generateKeyPairSync('rsa-pss', { hash: 'sha256' })\";\n" },
  ],
  'nexus.process-mainmodule': [
    { name: 'req.mainModule on another object', file: 'a.js', source: 'function f(req) { return req.mainModule; }\n' },
    { name: 'local object named process', file: 'a.js', source: 'const process = { mainModule: 1 };\nconsole.log(process.mainModule);\n' },
    { name: 'text in a string and a comment', file: 'a.js', source: "// process.mainModule\nconst s = 'process.mainModule';\n" },
    { name: 'already require.main', file: 'a.js', source: 'if (require.main === module) { start(); }\n' },
  ],
  'nexus.sys-to-util': [
    { name: 'relative sys', file: 'a.js', source: "require('./sys');\n" },
    { name: 'sys-info package and a subpath', file: 'a.js', source: "require('sys-info');\nrequire('sys/x');\n" },
    { name: 'text in a comment and a different string', file: 'a.js', source: "// require('sys')\nconst s = 'systems';\n" },
    { name: 'local require function', file: 'a.js', source: "function require(x) { return x; }\nrequire('other');\n" },
    { name: 'local require function asked for sys', file: 'a.js', source: "function require(x) { return x; }\nrequire('sys');\n" },
    { name: 'already util', file: 'a.mjs', source: "import util from 'node:util';\nexport default util;\n" },
  ],
};
