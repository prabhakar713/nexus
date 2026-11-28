import { describe, it, expect } from 'vitest';
import { analyseText } from '../src/detect/index.js';

describe('detect precision (M032: HC-09, HC-10, HC-11)', () => {
  describe('HC-09: fs.rmdir recursive option precision', () => {
    it('does not flag { recursive: false }', () => {
      const a = analyseText('a.mjs', "import fs from 'node:fs';\nfs.rmdirSync('/tmp/x', { recursive: false });\nfs.rmdir('/tmp/x', { recursive: false }, cb);\n");
      expect(a.findings).toEqual([]);
      expect(a.unproven).toEqual([]);
    });

    it('treats non-literal { recursive: flag } and shorthand { recursive } as UNPROVEN', () => {
      const a = analyseText('a.mjs', "import fs from 'node:fs';\nfs.rmdirSync('/tmp/x', { recursive: flag });\nfs.rmdirSync('/tmp/x', { recursive });\n");
      expect(a.findings).toEqual([]);
      expect(a.unproven.map((u) => u.reason)).toEqual(['unknown-arguments', 'unknown-arguments']);
    });
  });

  describe('HC-10: globalThis and global qualifiers', () => {
    it('detects globalThis.Buffer, global.Buffer, and element access as NX-R012:REVIEW', () => {
      const a = analyseText('a.js', "new globalThis.Buffer(5);\nglobal.Buffer('x');\nnew globalThis['Buffer'](5);\n");
      expect(a.findings.map((f) => `${f.ruleId}:${f.confidence}`)).toEqual(['NX-R012:REVIEW', 'NX-R012:REVIEW', 'NX-R012:REVIEW']);
    });

    it('detects globalThis.process.binding, global.process.binding, and const alias of globalThis', () => {
      const a = analyseText('a.js', "globalThis.process.binding('v8');\nglobal.process.binding('fs');\nconst g = globalThis;\ng.process.binding('crypto');\n");
      expect(a.findings.map((f) => `${f.ruleId}:${f.severity}:${f.confidence}`)).toEqual([
        'NX-R013:must-fix:SAFE',
        'NX-R013:verify:REVIEW',
        'NX-R013:must-fix:SAFE',
      ]);
    });

    it('detects globalThis.Error.captureStackTrace and globalThis.Promise(async)', () => {
      const a = analyseText('a.js', "globalThis.Error.captureStackTrace({});\nnew globalThis.Promise(async () => {});\n");
      expect(a.findings.map((f) => f.ruleId).sort()).toEqual(['NX-R034', 'NX-R063']);
    });

    it('NEGATIVE: a locally declared globalThis or global is not treated as the global object', () => {
      const a = analyseText('a.js', "const globalThis = { Buffer: class {}, process: { binding() {} } };\nnew globalThis.Buffer(5);\nglobalThis.process.binding('v8');\n");
      expect(a.findings).toEqual([]);
      expect(a.unproven).toEqual([]);
    });

    it('flags globalThis.crypto.createCipher as unresolved-binding when crypto is not imported', () => {
      const a = analyseText('a.js', "globalThis.crypto.createCipher('aes-256-cbc', 'k');\n");
      expect(a.unproven.map((u) => u.reason)).toContain('unresolved-binding');
    });
  });

  describe('HC-11: property aliases and dynamic-import defaults', () => {
    it('detects destructured default of dynamic import and direct .default access', () => {
      const a = analyseText('a.mjs', "const { default: u } = await import('node:util');\nu.isArray([]);\n(await import('node:crypto')).default.createCipher('a', 'b');\nconst m = await import('node:util');\nm.default.isArray([]);\n");
      expect(a.findings.map((f) => `${f.ruleId}:${f.confidence}`)).toEqual([
        'NX-R009:SAFE',
        'NX-R001:SAFE',
        'NX-R009:SAFE',
      ]);
    });

    it('reports a module held in an object property as UNPROVEN unfollowed-alias (never silent)', () => {
      const a = analyseText('a.js', "const u = require('util');\nconst h = { util: u };\nh.util.isArray([]);\nconst h2 = { util: require('node:util') };\nh2['util'].isArray([]);\n");
      expect(a.unproven.map((u) => u.reason)).toEqual(['unfollowed-alias', 'unfollowed-alias']);
    });

    it('NEGATIVE: an object property holding a plain local object is not reported', () => {
      const a = analyseText('a.js', "const h = { util: { isArray() { return false; } } };\nh.util.isArray([]);\n");
      expect(a.findings).toEqual([]);
      expect(a.unproven).toEqual([]);
    });
  });
});
