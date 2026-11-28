import { describe, it, expect } from 'vitest';
import { analyseText, detectInConfigText } from '../src/detect/index.js';
import { ALL_RULES, ruleById } from '../src/detect/rules.js';
import { T38_RULES } from '../src/detect/t38-rules.js';
import { REMOVED_NODE24_FLAGS, REPORTED_BY_NX_R044, flagsIn } from '../src/detect/t38-flags.js';
import { TOOLING_THRESHOLDS, T38_CONFIG_GLOB, analyseT38Config } from '../src/detect/t38-config-rules.js';
import { specifierNeedsExtension } from '../src/detect/t38-checks.js';
import { loadKnowledgeBase } from '../src/kb/index.js';

/** T38: positive and lookalike tests for NX-R049 to NX-R060 (and the NX-R042 secureProtocol supplement). */

/** `ruleId:confidence` of the findings of one rule in a source text. */
const of = (rule: string, src: string, file = 'a.js') => analyseText(file, src).findings.filter((f) => f.ruleId === rule).map((f) => `${f.ruleId}:${f.confidence}`);
const lines = (rule: string, src: string, file = 'a.js') => analyseText(file, src).findings.filter((f) => f.ruleId === rule).map((f) => f.line);
const cfg = (rule: string, file: string, text: string) => detectInConfigText(file, text).filter((f) => f.ruleId === rule);
const none = (rule: string, src: string, file = 'a.js') => expect(of(rule, src, file)).toEqual([]);

describe('T38 rule table', () => {
  it('NX-R049 to NX-R060 are registered once, contiguous, with every required field', () => {
    expect(T38_RULES.map((r) => r.id)).toEqual(Array.from({ length: 12 }, (_, i) => `NX-R${String(49 + i).padStart(3, '0')}`));
    for (const r of T38_RULES) {
      expect(ALL_RULES.filter((x) => x.id === r.id), r.id).toHaveLength(1);
      expect(ruleById(r.id), r.id).toBe(r);
      expect(r.message.length, r.id).toBeGreaterThan(80);
      expect(r.limitations.length, r.id).toBeGreaterThanOrEqual(3);
      expect(['must-fix', 'requires-testing', 'verify', 'recommended']).toContain(r.severity);
      expect(r.sinceMajor, r.id).toBeGreaterThanOrEqual(14);
      expect(r.source, r.id).toMatch(/^https:\/\/nodejs\.org\//);
      expect(['REVIEW', 'UNPROVEN'], `${r.id} is never SAFE: a detect rule has no rewrite`).toContain(r.confidence);
    }
  });
  it('every T38 rule is named by a KB entry from KB-105 on, and the rule and its entry agree on the source', () => {
    const kb = loadKnowledgeBase();
    for (const r of T38_RULES) {
      const entries = kb.entries.filter((e) => e.detectRuleIds.includes(r.id));
      expect(entries.length, r.id).toBe(1);
      expect(Number(entries[0]!.id.slice(3)), r.id).toBeGreaterThanOrEqual(105);
      expect(entries[0]!.source, r.id).toBe(r.source);
    }
  });
  it('a finding carries no source text: the message is the rule message and the line is a number', () => {
    const src = "const https = require('https');\nhttps.get('https://secret-host.example/token=abc123', cb);\n";
    const f = analyseText('a.js', src).findings.find((x) => x.ruleId === 'NX-R049')!;
    expect(JSON.stringify(f)).not.toMatch(/secret-host|abc123/);
    expect(f.line).toBe(2);
  });
});

describe('NX-R049 requests that use the global agent (keep-alive default)', () => {
  it('reports https.get, http.request and the ESM and destructured forms, capped at UNPROVEN', () => {
    expect(of('NX-R049', "const https = require('https');\nhttps.get('https://x/y', cb);\n")).toEqual(['NX-R049:UNPROVEN']);
    expect(of('NX-R049', "const http = require('node:http');\nhttp.request({ host: 'a' }, cb);\n")).toEqual(['NX-R049:UNPROVEN']);
    expect(of('NX-R049', "import https from 'https';\nhttps.get(u, cb);\n", 'a.mjs')).toEqual(['NX-R049:UNPROVEN']);
    expect(of('NX-R049', "const { get } = require('http');\nget(u, cb);\n")).toEqual(['NX-R049:UNPROVEN']);
  });
  it('is silent for an explicit agent, agent: false, a shorthand agent, a variable options object with an agent', () => {
    none('NX-R049', "const https = require('https');\nhttps.get(u, { agent: new https.Agent({ keepAlive: false }) }, cb);\n");
    none('NX-R049', "const https = require('https');\nhttps.get(u, { agent: false }, cb);\n");
    none('NX-R049', "const https = require('https');\nconst agent = new https.Agent();\nhttps.get(u, { agent }, cb);\n");
    none('NX-R049', "const http = require('http');\nconst opts = { host: 'a', agent: myAgent };\nhttp.request(opts, cb);\n");
  });
  it('is silent when the file assigns http.globalAgent or https.globalAgent itself', () => {
    none('NX-R049', "const https = require('https');\nhttps.globalAgent = new https.Agent({ keepAlive: false });\nhttps.get(u, cb);\n");
  });
  it('lookalikes: a local http object, an axios-style get, an unproven receiver, other http members', () => {
    none('NX-R049', "const http = { get() {} };\nhttp.get(u, cb);\n");
    none('NX-R049', "const axios = require('axios');\naxios.get(u);\n");
    none('NX-R049', 'function f(https) { return https.get(u, cb); }\n');
    none('NX-R049', "const http = require('http');\nhttp.createServer(h);\n");
    none('NX-R049', "const m = require('./http');\nm.get(u);\n");
  });
});

describe('NX-R050 assertions on V8 JSON.parse error text', () => {
  it('reports the V8 wording in a matcher argument, a regex, a comparison and a message property', () => {
    expect(of('NX-R050', "expect(() => JSON.parse('{')).toThrow('Unexpected end of JSON input');\n")).toEqual(['NX-R050:UNPROVEN']);
    expect(of('NX-R050', 'expect(() => JSON.parse(x)).toThrow(/Unexpected token .* in JSON at position/);\n')).toEqual(['NX-R050:UNPROVEN']);
    expect(of('NX-R050', "try { JSON.parse(x); } catch (e) { if (e.message === 'Unexpected token } in JSON at position 3') ok(); }\n")).toEqual(['NX-R050:UNPROVEN']);
    expect(of('NX-R050', "assert.throws(() => JSON.parse(x), { message: 'Unexpected token u in JSON at position 0' });\n")).toEqual(['NX-R050:UNPROVEN']);
    expect(of('NX-R050', "assert.throws(() => JSON.parse(x), { name: 'SyntaxError', message: 'is not valid JSON' });\n")).toEqual(['NX-R050:UNPROVEN']);
  });
  it('lookalikes: the error type, a message about something else, the same words in a log line, an unrelated string', () => {
    none('NX-R050', "expect(() => JSON.parse('{')).toThrow(SyntaxError);\n");
    none('NX-R050', "expect(() => run()).toThrow('Unexpected failure');\n");
    none('NX-R050', "console.log('Unexpected end of JSON input');\n");
    none('NX-R050', "const text = 'Unexpected end of JSON input';\n");
    none('NX-R050', "assert.throws(() => JSON.parse(x), { name: 'SyntaxError' });\n");
  });
});

describe('NX-R051 floating calls of in-file async functions', () => {
  it('reports a statement-level call of an async function, an async arrow and this.method()', () => {
    expect(of('NX-R051', 'async function save() {}\nfunction h() {\n  save();\n}\n')).toEqual(['NX-R051:UNPROVEN']);
    expect(of('NX-R051', 'const save = async () => {};\nsave();\n')).toEqual(['NX-R051:UNPROVEN']);
    expect(of('NX-R051', 'class A {\n  async save() {}\n  go() {\n    this.save();\n  }\n}\n')).toEqual(['NX-R051:UNPROVEN']);
    expect(lines('NX-R051', 'async function save() {}\nfunction h() {\n  save();\n}\n')).toEqual([3]);
  });
  it('lookalikes: await, void, return, .catch, assignment, a non-async function, a shadowing parameter, a sync class method', () => {
    none('NX-R051', 'async function save() {}\nasync function h() { await save(); }\n');
    none('NX-R051', 'async function save() {}\nvoid save();\n');
    none('NX-R051', 'async function save() {}\nfunction h() { return save(); }\n');
    none('NX-R051', 'async function save() {}\nsave().catch(log);\n');
    none('NX-R051', 'async function save() {}\nconst p = save();\n');
    none('NX-R051', 'function save() {}\nsave();\n');
    none('NX-R051', 'async function save() {}\nfunction h(save) { save(); }\n');
    none('NX-R051', 'class A {\n  save() {}\n  go() {\n    this.save();\n  }\n}\n');
    none('NX-R051', 'async function* gen() {}\ngen();\n');
  });
});

describe('NX-R052 npm and test tooling fingerprint (package.json)', () => {
  const pkg = (deps: Record<string, string>) => JSON.stringify({ name: 'x', devDependencies: deps }, null, 2);
  it('reports jest, ts-jest, ts-node, mocha, webpack and webpack-cli ranges below the thresholds, one finding per package, UNPROVEN', () => {
    for (const [name, threshold] of Object.entries(TOOLING_THRESHOLDS)) {
      const f = cfg('NX-R052', 'package.json', pkg({ [name]: `^${threshold - 1}.0.0` }));
      expect(f.map((x) => x.confidence), name).toEqual(['UNPROVEN']);
    }
    const two = cfg('NX-R052', 'package.json', pkg({ webpack: '^4.46.0', 'ts-node': '^8.10.2' }));
    expect(two).toHaveLength(2);
    expect(two.map((f) => f.line)).toEqual([4, 5]);
  });
  it('lookalikes: modern versions, tilde and range forms at or above the threshold, wildcards and tags, unrelated packages, a package named like a tool', () => {
    expect(cfg('NX-R052', 'package.json', pkg({ jest: '^29.7.0', webpack: '5.90.0', mocha: '>=9', 'ts-node': '~10.9.2' }))).toEqual([]);
    expect(cfg('NX-R052', 'package.json', pkg({ jest: '*', webpack: 'latest', mocha: 'x', 'ts-node': 'next' }))).toEqual([]);
    expect(cfg('NX-R052', 'package.json', pkg({ lodash: '^3.0.0', 'jest-extended': '^1.0.0', 'webpack-dev-server': '^3.0.0', 'mocha-junit-reporter': '^1.0.0' }))).toEqual([]);
    expect(cfg('NX-R052', 'package.json', '{ not json')).toEqual([]);
    expect(cfg('NX-R052', 'package.json', JSON.stringify({ dependencies: { constructor: '^1.0.0', hasOwnProperty: '^1.0.0' } }))).toEqual([]);
  });
  it('reads only package.json, and a dependency section only', () => {
    expect(cfg('NX-R052', 'composer.json', pkg({ webpack: '^4.0.0' }))).toEqual([]);
    expect(cfg('NX-R052', 'package.json', JSON.stringify({ name: 'webpack', version: '4.0.0', peerDependencies: { webpack: '^4.0.0' } }))).toEqual([]);
  });
});

describe('NX-R053 relative specifiers without an extension in ES modules', () => {
  it('reports extensionless and directory specifiers in static imports, exports and dynamic import in .mjs, .mts and .js', () => {
    expect(of('NX-R053', "import a from './a';\n", 'a.mjs')).toEqual(['NX-R053:REVIEW']);
    expect(of('NX-R053', "export * from '../lib';\n", 'a.mjs')).toEqual(['NX-R053:REVIEW']);
    expect(of('NX-R053', "import { x } from './dir/';\n", 'a.js')).toEqual(['NX-R053:REVIEW']);
    expect(of('NX-R053', "import x from '..';\n", 'a.mjs')).toEqual(['NX-R053:REVIEW']);
    expect(of('NX-R053', "const m = await import('./lazy');\n", 'a.mjs')).toEqual(['NX-R053:REVIEW']);
    expect(of('NX-R053', "import a from './a';\n", 'a.mts')).toEqual(['NX-R053:REVIEW']);
  });
  it('lookalikes: an extension, a package, a node: specifier, a type-only import, TypeScript imports, a non-literal dynamic import', () => {
    none('NX-R053', "import a from './a.js';\nimport b from './b.mjs';\nimport c from './c.json';\nimport d from './d.cjs';\n", 'a.mjs');
    none('NX-R053', "import a from 'lodash';\nimport b from 'node:fs';\nimport c from '@scope/pkg/sub';\n", 'a.mjs');
    none('NX-R053', "import type { T } from './types';\n", 'a.mts');
    none('NX-R053', "import a from './a';\n", 'a.ts');
    none('NX-R053', "import a from './a';\n", 'a.tsx');
    none('NX-R053', 'const m = await import(name);\n', 'a.mjs');
    none('NX-R053', "const a = require('./a');\n", 'a.js');
  });
  it('specifierNeedsExtension on its own', () => {
    expect(['./a', '../a', './a/b', './', '..', '.', './a/', './a.b'].map(specifierNeedsExtension)).toEqual([true, true, true, true, true, true, true, true]);
    expect(['./a.js', './a.mjs', './a.cjs', './a.json', './a.node', './a.wasm', './a.ts', './a.js?x=1', 'a', 'pkg/sub', '/abs/x'].map(specifierNeedsExtension)).toEqual(Array(11).fill(false));
  });
});

describe('NX-R054 spawn of a .bat or .cmd file without a shell', () => {
  it('reports a literal, a conditional, a const, a path.join tail and a template ending, REVIEW when the options are readable', () => {
    expect(of('NX-R054', "const { spawn } = require('child_process');\nspawn('npm.cmd', ['install']);\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('node:child_process');\ncp.spawnSync('build.bat', []);\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['i']);\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('child_process');\nconst c = 'run.CMD';\ncp.spawn(c, []);\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('child_process');\nconst path = require('path');\ncp.spawn(path.join(dir, 'x.bat'));\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn(`${dir}/x.cmd`, []);\n")).toEqual(['NX-R054:REVIEW']);
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn('a.cmd', [], { shell: false });\n")).toEqual(['NX-R054:REVIEW']);
  });
  it('is UNPROVEN when the options cannot be read: a spread, a variable from elsewhere, a computed shell value', () => {
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn('a.cmd', [], { ...base });\n")).toEqual(['NX-R054:UNPROVEN']);
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn('a.cmd', [], opts);\n")).toEqual(['NX-R054:UNPROVEN']);
    expect(of('NX-R054', "const cp = require('child_process');\ncp.spawn('a.cmd', [], { shell: useShell });\n")).toEqual(['NX-R054:UNPROVEN']);
  });
  it('lookalikes: shell: true or a shell path, an .exe, a plain command, a .cmd in an argument, exec, a local spawn, an unproven spawn', () => {
    none('NX-R054', "const cp = require('child_process');\ncp.spawn('npm.cmd', ['i'], { shell: true });\n");
    none('NX-R054', "const cp = require('child_process');\ncp.spawn('a.bat', { shell: 'cmd.exe' });\n");
    none('NX-R054', "const cp = require('child_process');\ncp.spawn('node.exe', ['a.cmd']);\n");
    none('NX-R054', "const cp = require('child_process');\ncp.spawn('npm', ['run', 'x.cmd']);\n");
    none('NX-R054', "const cp = require('child_process');\ncp.exec('a.cmd');\n");
    none('NX-R054', "const spawn = (x) => x;\nspawn('a.cmd');\n");
    none('NX-R054', "const m = require('./x');\nm.spawn('a.cmd');\n");
  });
});

describe('NX-R055 http servers without explicit timeouts', () => {
  it('reports createServer with no timeout anywhere in the file, for http and https', () => {
    expect(of('NX-R055', "const http = require('http');\nhttp.createServer(h).listen(80);\n")).toEqual(['NX-R055:UNPROVEN']);
    expect(of('NX-R055', "import https from 'node:https';\nhttps.createServer({ key, cert }, h);\n", 'a.mjs')).toEqual(['NX-R055:UNPROVEN']);
    expect(of('NX-R055', "const { createServer } = require('http');\ncreateServer(h);\n")).toEqual(['NX-R055:UNPROVEN']);
  });
  it('is silent when an option or an assignment sets requestTimeout, headersTimeout or keepAliveTimeout', () => {
    none('NX-R055', "const http = require('http');\nhttp.createServer({ requestTimeout: 30000 }, h);\n");
    none('NX-R055', "const http = require('http');\nhttp.createServer({ headersTimeout: 1 }, h);\n");
    none('NX-R055', "const http = require('http');\nconst o = { keepAliveTimeout: 5000 };\nhttp.createServer(o, h);\n");
    none('NX-R055', "const http = require('http');\nconst s = http.createServer(h);\ns.requestTimeout = 0;\n");
    none('NX-R055', "const http = require('http');\nconst s = http.createServer(h);\ns['headersTimeout'] = 1;\n");
    none('NX-R055', "const http = require('http');\nconst s = http.createServer(h);\ns.keepAliveTimeout = 65000;\n");
  });
  it('lookalikes: a local http, express, net.createServer, http.request, an unproven receiver', () => {
    none('NX-R055', 'const http = { createServer() {} };\nhttp.createServer(h);\n');
    none('NX-R055', "const express = require('express');\nconst app = express();\napp.listen(80);\n");
    none('NX-R055', "const net = require('net');\nnet.createServer(h);\n");
    none('NX-R055', "const http = require('http');\nhttp.request(o);\n");
    none('NX-R055', 'function f(http) { http.createServer(h); }\n');
  });
});

describe('NX-R056 flags that Node 24 rejects at start-up, outside package.json scripts', () => {
  it('the flag list is exactly the 13 executed exit-9 flags, and the NX-R044 overlap is a subset', () => {
    expect(REMOVED_NODE24_FLAGS).toHaveLength(13);
    expect(new Set(REMOVED_NODE24_FLAGS).size).toBe(13);
    for (const f of REPORTED_BY_NX_R044) expect(REMOVED_NODE24_FLAGS).toContain(f);
    expect(flagsIn('--no-experimental-fetch app.js')).toEqual(['--no-experimental-fetch']);
    expect(flagsIn('--experimental-permission=fs --harmony-weak-refs')).toEqual(['--experimental-permission', '--harmony-weak-refs']);
    expect(flagsIn('--openssl-legacy-provider --tls-min-v1.0 --experimental-specifier-resolution=node --experimental-loader=x')).toEqual([]);
    expect(flagsIn('--no-experimental-fetch', ['--no-experimental-fetch'])).toEqual([]);
  });
  it('reports execArgv and env.NODE_OPTIONS in child_process options, REVIEW', () => {
    expect(of('NX-R056', "const cp = require('child_process');\ncp.fork('w.js', [], { execArgv: ['--experimental-policy=p.json'] });\n")).toEqual(['NX-R056:REVIEW']);
    expect(of('NX-R056', "const cp = require('child_process');\ncp.spawn('x', [], { env: { NODE_OPTIONS: '--harmony-top-level-await' } });\n")).toEqual(['NX-R056:REVIEW']);
    expect(of('NX-R056', "const cp = require('child_process');\nconst o = { execArgv: ['--trace-atomics-wait'] };\ncp.fork('w.js', o);\n")).toEqual(['NX-R056:REVIEW']);
  });
  it('reports arguments after node or process.execPath, exec strings that start node, and NODE_OPTIONS assignments', () => {
    expect(of('NX-R056', "const cp = require('child_process');\ncp.spawn('node', ['--experimental-default-type=module', 'a.js']);\n")).toEqual(['NX-R056:REVIEW']);
    expect(of('NX-R056', "const cp = require('child_process');\ncp.spawnSync(process.execPath, ['--harmony-weak-refs', 'a.js']);\n")).toEqual(['NX-R056:REVIEW']);
    expect(of('NX-R056', "const cp = require('child_process');\ncp.execSync('node --experimental-network-imports a.js');\n")).toEqual(['NX-R056:REVIEW']);
    expect(of('NX-R056', "process.env.NODE_OPTIONS = '--no-experimental-fetch';\n")).toEqual(['NX-R056:REVIEW']);
  });
  it('lookalikes: an ordinary execArgv, a flag that Node 24 accepts, fork arguments (they go to the script), another program, a local fork, an unrelated env var', () => {
    none('NX-R056', "const cp = require('child_process');\ncp.fork('w.js', [], { execArgv: ['--inspect'] });\n");
    none('NX-R056', "const cp = require('child_process');\ncp.fork('w.js', [], { execArgv: ['--openssl-legacy-provider'] });\n");
    none('NX-R056', "const cp = require('child_process');\ncp.fork('w.js', ['--no-experimental-fetch']);\n");
    none('NX-R056', "const cp = require('child_process');\ncp.spawn('mytool', ['--no-experimental-fetch']);\n");
    none('NX-R056', "const cp = require('child_process');\ncp.exec('mytool --no-experimental-fetch');\n");
    none('NX-R056', "const fork = () => 1;\nfork('w.js', [], { execArgv: ['--experimental-policy'] });\n");
    none('NX-R056', "process.env.OTHER = '--no-experimental-fetch';\n");
    none('NX-R056', "process.env.NODE_OPTIONS = '--max-old-space-size=4096';\n");
    none('NX-R056', "const process = { env: {} };\nprocess.env.NODE_OPTIONS = '--no-experimental-fetch';\n");
  });
  describe('configuration files', () => {
    it('a Kubernetes manifest, a Helm template, and a compose file with a flag that NX-R044 does not cover', () => {
      const k8s = 'spec:\n  containers:\n    - name: a\n      command: ["node", "--harmony-weak-refs", "app.js"]\n';
      expect(cfg('NX-R056', 'k8s/deploy.yaml', k8s).map((f) => `${f.line}:${f.confidence}`)).toEqual(['4:REVIEW']);
      expect(cfg('NX-R056', 'helm/templates/dep.yml', 'env:\n  - name: NODE_OPTIONS\n    value: "--experimental-default-type=module"\n').map((f) => f.line)).toEqual([3]);
      expect(cfg('NX-R056', 'api-deployment.yaml', k8s)).toHaveLength(1);
      expect(cfg('NX-R056', 'docker-compose.yml', 'services:\n  a:\n    environment:\n      NODE_OPTIONS: --experimental-policy=p.json\n').map((f) => f.line)).toEqual([4]);
      expect(cfg('NX-R056', 'ecosystem.config.js', "module.exports = { apps: [{ node_args: '--harmony-top-level-await' }] };\n")).toHaveLength(1);
    });
    it('NX-R044 owns its five flags in PM2 and compose: NX-R056 does not report them there, but does report them in Kubernetes files', () => {
      expect(cfg('NX-R056', 'docker-compose.yml', 'services:\n  a:\n    command: node --no-experimental-fetch a.js\n')).toEqual([]);
      expect(cfg('NX-R056', 'ecosystem.config.js', "module.exports = { apps: [{ node_args: '--experimental-permission' }] };\n")).toEqual([]);
      expect(cfg('NX-R056', 'k8s/d.yaml', 'command: ["node", "--no-experimental-fetch", "a.js"]\n')).toHaveLength(1);
    });
    it('lookalikes: a comment, a flag Node 24 accepts, an ordinary manifest, a YAML file outside any manifest path, a .env file', () => {
      expect(cfg('NX-R056', 'k8s/d.yaml', '# command: node --harmony-weak-refs\nimage: x\n')).toEqual([]);
      expect(cfg('NX-R056', 'docker-compose.yml', 'services:\n  a:\n    command: node --openssl-legacy-provider a.js\n')).toEqual([]);
      expect(cfg('NX-R056', 'k8s/d.yaml', 'command: ["node", "--max-old-space-size=4096", "a.js"]\n')).toEqual([]);
      expect(analyseT38Config('config/settings.yaml', 'x: --harmony-weak-refs\n')).toEqual([]);
      expect(analyseT38Config('.env', 'NODE_OPTIONS=--harmony-weak-refs\n')).toEqual([]);
      expect(analyseT38Config('.env.production', 'NODE_OPTIONS=--harmony-weak-refs\n')).toEqual([]);
    });
    it('the extra glob never matches a .env file and is narrow', () => {
      expect(T38_CONFIG_GLOB.join(' ')).not.toMatch(/\.env/);
      expect(T38_CONFIG_GLOB.every((g) => /ya?ml/.test(g))).toBe(true);
    });
  });
});

describe('NX-R057 ERR_REQUIRE_ESM fallbacks', () => {
  it('reports a catch that tests ERR_REQUIRE_ESM and falls back to import(), and a function that tests the code and re-imports', () => {
    expect(of('NX-R057', "try { x = require('p'); } catch (e) { if (e.code === 'ERR_REQUIRE_ESM') x = await import('p'); }\n", 'a.mjs')).toEqual(['NX-R057:REVIEW']);
    expect(of('NX-R057', "async function load(n) {\n  try { return require(n); } catch (e) {\n    if (e.code !== 'ERR_REQUIRE_ESM') throw e;\n    return import(n);\n  }\n}\n")).toEqual(['NX-R057:REVIEW']);
  });
  it('lookalikes: the code with no import(), an import() with another code, the string in a log only', () => {
    none('NX-R057', "try { require('p'); } catch (e) { if (e.code === 'ERR_REQUIRE_ESM') throw e; }\n");
    none('NX-R057', "try { require('p'); } catch (e) { if (e.code === 'MODULE_NOT_FOUND') return import('q'); }\n");
    none('NX-R057', "const code = 'ERR_REQUIRE_ESM';\nconst m = import('p');\n");
  });
});

describe('NX-R058 Node version gates', () => {
  it('reports reads of process.version and process.versions.node, including element access and a comparison', () => {
    expect(of('NX-R058', "const major = Number(process.versions.node.split('.')[0]);\n")).toEqual(['NX-R058:REVIEW']);
    expect(of('NX-R058', "if (process.version.startsWith('v14')) legacy();\n")).toEqual(['NX-R058:REVIEW']);
    expect(of('NX-R058', "const v = process['versions']['node'];\n")).toEqual(['NX-R058:REVIEW']);
    expect(of('NX-R058', "const [major] = process.version.slice(1).split('.');\n")).toEqual(['NX-R058:REVIEW']);
  });
  it('lookalikes: v8, uv, console output, an object property value, a stubbed assignment, a local process, a version of something else', () => {
    none('NX-R058', 'const v = process.versions.v8;\n');
    none('NX-R058', 'const v = process.versions.uv;\n');
    none('NX-R058', 'console.log(process.version);\n');
    none('NX-R058', "console.log('node ' + process.version);\n");
    none('NX-R058', 'console.log(`node ${process.version}`);\n');
    none('NX-R058', 'const info = { node: process.version };\n');
    none('NX-R058', "process.version = 'v99.0.0';\n");
    none('NX-R058', "const process = { version: 'x' };\nconst v = process.version;\n");
    none('NX-R058', 'const v = pkg.version;\nconst w = os.version();\n');
  });
});

describe('NX-R059 global fetch-family polyfills', () => {
  it('reports unguarded global and globalThis assignments, Object.assign, defineProperty, and side-effect polyfill imports and requires', () => {
    expect(of('NX-R059', "global.fetch = require('node-fetch');\n")).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', 'globalThis.Headers = H;\n')).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', "globalThis['AbortController'] = AC;\n")).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', 'Object.assign(globalThis, { fetch, Request });\n')).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', "Object.defineProperty(global, 'fetch', { value: f });\n")).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', "import 'whatwg-fetch';\n", 'a.mjs')).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', "require('isomorphic-fetch');\n")).toEqual(['NX-R059:REVIEW']);
    expect(of('NX-R059', "import 'node-fetch/polyfill';\n", 'a.mjs')).toEqual(['NX-R059:REVIEW']);
  });
  it('is silent for assignments guarded by a missing-global check, ||=, ??= and for fallback forms', () => {
    none('NX-R059', 'if (!globalThis.fetch) globalThis.fetch = f;\n');
    none('NX-R059', "if (typeof fetch === 'undefined') { global.fetch = f; }\n");
    none('NX-R059', "if (typeof globalThis.fetch !== 'function') globalThis.fetch = f;\n");
    none('NX-R059', 'globalThis.fetch = globalThis.fetch || f;\n');
    none('NX-R059', 'global.Headers = global.Headers ?? H;\n');
    none('NX-R059', 'const g = !globalThis.fetch ? (globalThis.fetch = f) : 0;\n');
  });
  it('lookalikes: a local fetch, an import whose value is used, other globals, a non-global object, unrelated Object.assign', () => {
    none('NX-R059', 'const fetch = require("node-fetch");\nfetch(u);\n');
    none('NX-R059', "import fetch from 'node-fetch';\nfetch(u);\n", 'a.mjs');
    none('NX-R059', "const f = require('isomorphic-fetch');\n");
    none('NX-R059', 'globalThis.myFlag = 1;\n');
    none('NX-R059', 'window.fetch = f;\nself.fetch = f;\n');
    none('NX-R059', 'const opts = {};\nopts.fetch = f;\n');
    none('NX-R059', 'Object.assign(config, { fetch });\n');
    none('NX-R059', 'function g(globalThis) { globalThis.fetch = f; }\n');
  });
});

describe('NX-R060 fs.exists and Buffer#slice', () => {
  it('reports fs.exists as a member, a named import, a destructure; and slice on a proven Buffer', () => {
    expect(of('NX-R060', "const fs = require('fs');\nfs.exists(p, cb);\n")).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "import fs from 'node:fs';\nfs.exists(p, cb);\n", 'a.mjs')).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "import { exists } from 'fs';\n", 'a.mjs')).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "const { exists } = require('fs');\n")).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "const b = Buffer.from('abc');\nconst s = b.slice(1);\n")).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', 'const s = Buffer.alloc(4).slice(1, 2);\n')).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "const crypto = require('crypto');\nconst r = crypto.randomBytes(8);\nr.slice(0, 4);\n")).toEqual(['NX-R060:REVIEW']);
    expect(of('NX-R060', "const fs = require('fs');\nconst d = fs.readFileSync(p);\nd.slice(2);\n")).toEqual(['NX-R060:REVIEW']);
  });
  it('lookalikes: Array and string slice, an unproven receiver, readFileSync with an encoding, fs.existsSync, fs.promises.exists-like names, a local fs, subarray', () => {
    none('NX-R060', 'const a = [1, 2, 3];\nconst s = a.slice(1);\n');
    none('NX-R060', "const s = 'abc'.slice(1);\n");
    none('NX-R060', 'function f(b) { return b.slice(1); }\n');
    none('NX-R060', "const fs = require('fs');\nconst t = fs.readFileSync(p, 'utf8');\nt.slice(1);\n");
    none('NX-R060', "const fs = require('fs');\nfs.existsSync(p);\n");
    none('NX-R060', 'const fs = { exists() {} };\nfs.exists(p);\n');
    none('NX-R060', "const b = Buffer.from('abc');\nb.subarray(1);\n");
    none('NX-R060', "const cache = require('./cache');\ncache.exists(k);\n");
    none('NX-R060', "const b = Buffer.from('abc');\nconst Buffer2 = 1;\nlet c = Buffer2.slice;\n");
  });
});

describe('NX-R042 supplement: legacy secureProtocol', () => {
  it('reports a legacy method in a tls, https or http2 call, with the secureProtocol wording', () => {
    for (const m of ['TLSv1_method', 'TLSv1_1_method', 'SSLv3_method', 'SSLv2_client_method', 'TLSv1_1_server_method']) {
      expect(of('NX-R042', `const tls = require('tls');\ntls.connect({ secureProtocol: '${m}' });\n`), m).toEqual(['NX-R042:REVIEW']);
    }
    expect(of('NX-R042', "const https = require('https');\nhttps.request({ host: 'a', secureProtocol: 'TLSv1_method' });\n")).toEqual(['NX-R042:REVIEW']);
    const f = analyseText('a.js', "const tls = require('tls');\ntls.createServer({ secureProtocol: 'TLSv1_method' });\n").findings.find((x) => x.ruleId === 'NX-R042')!;
    expect(f.message).toMatch(/secureProtocol/);
  });
  it('lookalikes: TLSv1_2_method, TLS_method, an unrelated call, a local tls, a variable value', () => {
    none('NX-R042', "const tls = require('tls');\ntls.connect({ secureProtocol: 'TLSv1_2_method' });\n");
    none('NX-R042', "const tls = require('tls');\ntls.connect({ secureProtocol: 'TLS_method' });\n");
    none('NX-R042', "const https = require('https');\nhttps.request({ host: 'a', method: 'GET' });\n");
    none('NX-R042', "const tls = { connect() {} };\ntls.connect({ secureProtocol: 'TLSv1_method' });\n");
    none('NX-R042', "const tls = require('tls');\ntls.connect({ secureProtocol: proto });\n");
    none('NX-R042', "other.connect({ secureProtocol: 'TLSv1_method' });\n");
  });
});
