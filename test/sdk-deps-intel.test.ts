import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyEdits } from '../src/core/edit.js';
import { newAnalysisProject } from '../src/core/project.js';
import { makeDir } from './helpers.js';

const CLI = path.resolve(import.meta.dirname, '..', 'dist', 'cli', 'index.js');
const dirs: string[] = [];
const mk = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-step10-'));
  dirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('Step 10: Declarative SDK, recipe commands, --type-aware, advisories/VEX, licences, deps why/unused, and update-plan', () => {
  it('T160-T162: compiles declarative YAML recipes, runs binding-aware rewrites + idempotency, and lints SDK rules', async () => {
    const { compileDeclarativeRecipe } = await import('../src/declarative/index.js');
    const { lintRecipeSource, runRecipeFixtureTests } = await import('../src/sdk/index.js');

    const recipe = compileDeclarativeRecipe({
      schemaVersion: 1,
      id: 'custom.util-is-regexp',
      title: 'Replace util.isRegExp with x instanceof RegExp',
      module: 'util',
      members: ['isRegExp'],
      mode: 'call-template',
      replacementTemplate: '($arg0 instanceof RegExp)',
      sinceMajor: 24,
    });

    const fixtureOutcome = runRecipeFixtureTests(recipe, [
      {
        name: 'rewrites bound util.isRegExp',
        code: "const { isRegExp } = require('util');\nmodule.exports = (x) => isRegExp(x);\n",
        expected: "const { isRegExp } = require('util');\nmodule.exports = (x) => (x instanceof RegExp);\n",
        shouldChange: true,
      },
      {
        name: 'lookalike local function named isRegExp is untouched',
        code: "function isRegExp(v) { return false; }\nmodule.exports = (x) => isRegExp(x);\n",
        shouldChange: false,
      },
    ]);
    expect(fixtureOutcome.passed).toBe(true);
    expect(fixtureOutcome.failed).toBe(0);

    // Sandbox lint rejects fs/net usage and approves clean recipe code
    const badLint = lintRecipeSource("import fs from 'node:fs'; export const r = { id: 'x', analyse() {} };", 'bad.ts');
    expect(badLint.ok).toBe(false);
    expect(badLint.errors.some((e: string) => /node:fs/i.test(e))).toBe(true);

    const goodLint = lintRecipeSource(
      "import { resolveExpression } from '../core/binding.js'; export const r = { id: 'custom.x', analyse(sf) { return resolveExpression ? [] : []; } };",
      'good.ts',
    );
    expect(goodLint.ok).toBe(true);

    // CLI `nexus recipe new` + `nexus recipe lint`
    const outDir = mk();
    execFileSync(process.execPath, [CLI, 'recipe', 'new', 'custom.demo', '--out', outDir], { encoding: 'utf8' });
    expect(existsSync(path.join(outDir, 'custom.demo.ts'))).toBe(true);
    expect(existsSync(path.join(outDir, 'custom.demo.test.ts'))).toBe(true);
    const lintRes = JSON.parse(execFileSync(process.execPath, [CLI, 'recipe', 'lint', path.join(outDir, 'custom.demo.ts')], { encoding: 'utf8' }));
    expect(lintRes.ok).toBe(true);
  });

  it('T163: 2-pass project scanner resolves cross-file exported alias & detect --type-aware handles TS config cleanly', async () => {
    const { scanProjectTwoPass } = await import('../src/sdk/index.js');
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'twopass-svc', version: '1.0.0', engines: { node: '18' } }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', allowJs: true } }),
      'src/helper.js': "const url = require('url'); exports.parseUrl = url.parse;\n",
      'src/index.js': "const { parseUrl } = require('./helper');\nexports.go = (u) => parseUrl(u);\n",
      'src/plain.ts': "const obj = { _headers: { a: 1 } };\nexport const h = obj._headers;\n",
    });

    const summary = await scanProjectTwoPass(dir);
    expect(summary.exportedAliases.some((a: any) => a.file === 'src/helper.js' && a.exportName === 'parseUrl' && a.module === 'url' && a.member === 'parse')).toBe(true);
    expect(summary.crossFileFindings.some((f: any) => f.file === 'src/index.js' && f.module === 'url' && f.member === 'parse')).toBe(true);

    const out = execFileSync(process.execPath, [CLI, 'detect', dir, '--type-aware'], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    expect(parsed.typeAware).toBeDefined();
    expect(parsed.typeAware.suppressedNonNode).toBeGreaterThanOrEqual(1);
  });

  it('E02 & T173: offline OSV advisories + CycloneDX VEX + SPDX licence policy check', () => {
    const work = mk();
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'adv-svc', version: '1.0.0', dependencies: { minimist: '1.2.5', 'gpl-lib': '1.0.0' } }),
      'package-lock.json': JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { minimist: '1.2.5', 'gpl-lib': '1.0.0' } },
          'node_modules/minimist': { version: '1.2.5', license: 'MIT' },
          'node_modules/gpl-lib': { version: '1.0.0', license: 'GPL-3.0-only' },
        },
      }),
    });
    const dbPath = path.join(work, 'osv-db.json');
    const vexPath = path.join(work, 'vex.json');
    const policyPath = path.join(work, 'licence-policy.json');
    writeFileSync(dbPath, JSON.stringify({
      advisories: [
        { id: 'GHSA-xvch-5gv4-984h', package: 'minimist', affectedRanges: ['<1.2.6'], fixedVersion: '1.2.6', severity: 'critical', summary: 'Prototype pollution in minimist' },
      ],
    }));
    writeFileSync(policyPath, JSON.stringify({ deny: ['GPL-3.0-only'], warnUnknown: true }));

    const advOut = JSON.parse(execFileSync(process.execPath, [CLI, 'advisories', dir, '--db', dbPath, '--vex-out', vexPath], { encoding: 'utf8' }));
    expect(advOut.matches.length).toBe(1);
    expect(advOut.matches[0].id).toBe('GHSA-xvch-5gv4-984h');
    const vex = JSON.parse(readFileSync(vexPath, 'utf8'));
    expect(vex.bomFormat).toBe('CycloneDX');
    expect(vex.vulnerabilities.length).toBe(1);

    let licenceExit = 0;
    let licenceOut: any;
    try {
      const s = execFileSync(process.execPath, [CLI, 'licences', dir, '--policy', policyPath], { encoding: 'utf8', stdio: 'pipe' });
      licenceOut = JSON.parse(s);
    } catch (e: any) {
      licenceExit = e.status;
      licenceOut = JSON.parse(e.stdout.toString());
    }
    expect(licenceExit).toBe(1);
    expect(licenceOut.violations.some((v: any) => v.name === 'gpl-lib' && v.license === 'GPL-3.0-only')).toBe(true);
  });

  it('T174 & T175: deps --unused / --why and LEAP offline update-plan', () => {
    const work = mk();
    const dir = makeDir({
      'package.json': JSON.stringify({ name: 'deps-intel', version: '1.0.0', dependencies: { express: '^4.18.0', 'unused-pkg': '^1.0.0' } }),
      'package-lock.json': JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { express: '^4.18.0', 'unused-pkg': '^1.0.0' } },
          'node_modules/express': { version: '4.18.2', dependencies: { 'body-parser': '1.20.1' } },
          'node_modules/body-parser': { version: '1.20.1' },
          'node_modules/unused-pkg': { version: '1.0.0', hasInstallScript: true },
        },
      }),
      'src/app.js': "const express = require('express');\nmodule.exports = express();\n",
    });

    const unusedOut = JSON.parse(execFileSync(process.execPath, [CLI, 'deps', dir, '--target', '24', '--unused'], { encoding: 'utf8' }));
    expect(unusedOut.unusedDirect).toEqual(['unused-pkg']);

    const whyOut = JSON.parse(execFileSync(process.execPath, [CLI, 'deps', dir, '--target', '24', '--why', 'body-parser'], { encoding: 'utf8' }));
    expect(whyOut.whyPaths).toEqual([['express', 'body-parser']]);

    const catalogPath = path.join(work, 'leap-catalog.json');
    writeFileSync(catalogPath, JSON.stringify({
      exportedAt: '2026-11-28T00:00:00Z',
      packages: {
        express: ['4.18.2', '4.21.1', '5.0.1'],
        'unused-pkg': ['1.0.0', '1.1.0'],
      },
    }));
    const planOut = JSON.parse(execFileSync(process.execPath, [CLI, 'update-plan', dir, '--catalog', catalogPath, '--now', '2026-11-28T10:00:00Z'], { encoding: 'utf8' }));
    expect(planOut.groups.length).toBeGreaterThanOrEqual(2);
    expect(planOut.groups.some((g: any) => g.package === 'express' && g.latestInLeap === '5.0.1')).toBe(true);
  });
});
