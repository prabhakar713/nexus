import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAutonomousDiagnostics, renderDiagnosticsMarkdown } from '../src/healing/diagnostics.js';
import { classifyFailure, captureRegressionFixture } from '../src/healing/failure-classifier.js';
import { validateTransformation } from '../src/healing/validator.js';
import { attemptSafeRepair } from '../src/healing/auto-repair.js';

const CLI_PATH = path.resolve('dist/cli/index.js');

describe('Prompt 9 Autonomous Self-Healing & Diagnostics Engine', () => {
  it('runAutonomousDiagnostics and renderDiagnosticsMarkdown produce full explainability reports via API and CLI', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-diag-'));
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'diag-svc', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.2' } }));
    writeFileSync(path.join(dir, 'src', 'index.js'), "const express = require('express');\nconst util = require('util');\nmodule.exports = () => util.isArray([]);\n");
    const mdOut = path.join(dir, 'diag.md');

    try {
      const rep = await runAutonomousDiagnostics(dir, 18, 24);
      expect(rep.schema).toBe(1);
      expect(rep.frameworksDetected).toContain('Express.js');
      expect(rep.selectedRecipes.length).toBeGreaterThan(0);
      expect(renderDiagnosticsMarkdown(rep)).toContain('# NEXUS Autonomous Migration Diagnostics');

      const cliOut = execFileSync(process.execPath, [CLI_PATH, 'diagnose', dir, '--from', '18', '--to', '24', '--md-out', mdOut, '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliOut).risk.level).toBeTruthy();
      expect(existsSync(mdOut)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);

  it('validateTransformation accepts valid rewrites and restores original on syntax or dropped-export regressions', () => {
    const before = `export function keepMe(x: number): number {\n  return x + 1;\n}\n`;
    const validAfter = `export function keepMe(x: number): number {\n  return x + 2;\n}\n`;
    const brokenSyntax = `export function keepMe(x: number): number {\n  return x + ;\n}\n`;
    const droppedExport = `function keepMe(x: number): number {\n  return x + 1;\n}\n`;

    const ok = validateTransformation('a.ts', before, validAfter);
    expect(ok.valid).toBe(true);
    expect(ok.restored).toBe(false);

    const synFail = validateTransformation('a.ts', before, brokenSyntax);
    expect(synFail.valid).toBe(false);
    expect(synFail.restored).toBe(true);
    expect(synFail.resultingText).toBe(before);
    expect(synFail.failureAnalysis?.category).toBe('parsing-failure');

    const expFail = validateTransformation('a.ts', before, droppedExport);
    expect(expFail.valid).toBe(false);
    expect(expFail.restored).toBe(true);
    expect(expFail.semanticWarnings[0]).toContain('keepMe');
  });

  it('classifyFailure and captureRegressionFixture classify errors and write sanitized fixtures', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-reg-'));
    try {
      const peer = classifyFailure('ERESOLVE unable to resolve peer dependency');
      expect(peer.category).toBe('peer-conflict');

      const cliFail = execFileSync(process.execPath, [CLI_PATH, 'classify-failure', '--message', 'error TS2339: Property missing', '--json'], { encoding: 'utf8' });
      expect(JSON.parse(cliFail).category).toBe('typecheck-failure');

      const { fixtureFile } = captureRegressionFixture(dir, {
        id: 'reg-001',
        fromMajor: 18,
        toMajor: 24,
        framework: 'express',
        language: 'ts',
        recipeId: 'nexus.express-5',
        failureCategory: 'parsing-failure',
        failingSource: 'app.del("/x", cb);',
        errorMessage: 'Unexpected token with token FAKE_SECRET_DO_NOT_LEAK',
        expectedResult: 'app.delete("/x", cb);',
      });
      expect(existsSync(fixtureFile)).toBe(true);
      expect(readFileSync(fixtureFile, 'utf8')).not.toContain('FAKE_SECRET_DO_NOT_LEAK');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('attemptSafeRepair repairs missing node:assert binding and duplicate semicolons safely', () => {
    const src = `export function check(x: number) {\n  process.assert(x > 0, 'ok');;\n}\n`;
    const r1 = attemptSafeRepair('check.ts', src, 'process-assert-no-binding');
    expect(r1.repaired).toBe(true);
    expect(r1.text).toContain("import assert from 'node:assert';");
    expect(r1.text).toContain("assert.ok(x > 0, 'ok')");

    const r2 = attemptSafeRepair('check.ts', r1.text, 'duplicate-semicolon');
    expect(r2.repaired).toBe(true);
    expect(r2.text).not.toContain(';;');
  });
});
