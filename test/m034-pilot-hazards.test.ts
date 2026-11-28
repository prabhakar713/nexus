import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { analyseText, detectInDir } from '../src/detect/index.js';
import { runSuggest, type ProposalReport } from '../src/commands/suggest.js';
import { RECIPES } from '../src/recipes/index.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAYMENTS_DIR = path.join(REPO_ROOT, 'pilot', 'payments-service-node14');

describe('M034: pilot source hazards detection and labelling', () => {
  it('H15: flags crypto.createSign/createVerify with RSA-SHA1 / SHA1 under NX-R035 REVIEW', () => {
    const a = analyseText('a.js', [
      "const crypto = require('crypto');",
      "crypto.createSign('RSA-SHA1');",
      "crypto.createVerify('RSA-SHA1');",
      "crypto.createSign('RSA-SHA256');",
    ].join('\n'));
    expect(a.findings.map((f) => `${f.line}:${f.ruleId}:${f.confidence}`)).toEqual([
      '2:NX-R035:REVIEW',
      '3:NX-R035:REVIEW',
    ]);
  });

  it('H33 & H34: flags require("*.json") and free __dirname / __filename as NX-R064 REVIEW (respects local shadow)', () => {
    const a = analyseText('a.js', [
      "const cfg = require('./fee-schedule.json');",
      "const p = path.join(__dirname, 'data');",
      "const f = __filename;",
      "const pkg = require('express');",
    ].join('\n'));
    expect(a.findings.map((f) => `${f.line}:${f.ruleId}:${f.severity}:${f.confidence}`)).toEqual([
      '1:NX-R064:recommended:REVIEW',
      '2:NX-R064:recommended:REVIEW',
      '3:NX-R064:recommended:REVIEW',
    ]);
    const shadowed = analyseText('b.js', "function f(__dirname) { return __dirname; }\nfunction require() {}\nrequire('./a.json');\n");
    expect(shadowed.findings).toEqual([]);
  });

  it('H37: flags shared supertest request(app) agent variable as NX-R065 UNPROVEN (ignores per-call request(app))', () => {
    const a = analyseText('test/harness.js', [
      "const request = require('supertest');",
      "const agent = request(built.app);",
      "request(built.app).get('/health');",
    ].join('\n'));
    expect(a.findings.map((f) => `${f.line}:${f.ruleId}:${f.severity}:${f.confidence}`)).toEqual([
      '2:NX-R065:requires-testing:UNPROVEN',
    ]);
  });

  it.skipIf(!existsSync(PAYMENTS_DIR))('payments-service-node14 detects H14, H15, H20, H29, H31, H32, H33, H34, H37 and never labels createCipher as a SAFE rewrite', async () => {
    const det = await detectInDir(PAYMENTS_DIR);
    const has = (fileSub: string, ruleId: string) => det.findings.some((f) => f.file.endsWith(fileSub) && f.ruleId === ruleId);
    expect(has('src/legacy/crypto-legacy.js', 'NX-R035')).toBe(true); // H14 pbkdf2 + H15 RSA-SHA1
    expect(det.findings.some((f) => f.file.endsWith('src/legacy/crypto-legacy.js') && f.line === 58 && f.ruleId === 'NX-R035')).toBe(true); // H15 createSign('RSA-SHA1')
    expect(has('src/legacy/runtime-legacy.js', 'NX-R061')).toBe(true); // H20 domain
    expect(has('src/legacy/runtime-legacy.js', 'NX-R036')).toBe(true); // H29 EventEmitter.listenerCount
    expect(has('src/server.js', 'NX-R062')).toBe(true); // H31 module.parent
    expect(has('src/domain/money.js', 'NX-R063')).toBe(true); // H32 Error.captureStackTrace
    expect(has('src/domain/money.js', 'NX-R064')).toBe(true); // H33 require('*.json')
    expect(has('src/config.js', 'NX-R064')).toBe(true); // H34 __dirname
    expect(has('test/helpers/harness.js', 'NX-R065')).toBe(true); // H37 shared supertest agent

    // H11 createCipher has NO auto-recipe in RECIPES and only REVIEW in suggest
    expect(RECIPES.some((r) => /createcipher/i.test(r.id))).toBe(false);
    const sug = await runSuggest({ project: PAYMENTS_DIR });
    const proposals = (sug.stdout as { proposals: ProposalReport[] }).proposals;
    const cc = proposals.filter((p) => p.recipe.includes('createcipher'));
    expect(cc.length).toBeGreaterThan(0);
    expect(cc.every((p) => p.confidence === 'REVIEW')).toBe(true);
  });
});
