/**
 * Build System & Tooling Configuration Analyzer (Phase 5).
 *
 * Audits tsconfig.json, Babel, Webpack, Vite, Rollup, esbuild, Jest, Vitest,
 * ESLint, and Prettier configurations for Node 20/22/24 compatibility issues.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ts } from 'ts-morph';

export interface ToolingConfigFinding {
  tool: string;
  file: string;
  status: 'compatible' | 'warning' | 'incompatible';
  message: string;
  recommendedAction: string;
}

export interface BuildToolingAnalysisReport {
  schema: 1;
  dir: string;
  targetMajor: number;
  detectedConfigs: Array<{ tool: string; file: string }>;
  findings: ToolingConfigFinding[];
}

const TOOL_FILES: Array<{ tool: string; files: string[] }> = [
  { tool: 'typescript', files: ['tsconfig.json'] },
  { tool: 'babel', files: ['.babelrc', '.babelrc.json', 'babel.config.js', 'babel.config.cjs', 'babel.config.mjs', 'babel.config.json'] },
  { tool: 'webpack', files: ['webpack.config.js', 'webpack.config.cjs', 'webpack.config.mjs', 'webpack.config.ts'] },
  { tool: 'vite', files: ['vite.config.js', 'vite.config.ts', 'vite.config.mjs'] },
  { tool: 'rollup', files: ['rollup.config.js', 'rollup.config.mjs', 'rollup.config.ts'] },
  { tool: 'esbuild', files: ['esbuild.config.js', 'esbuild.config.mjs'] },
  { tool: 'jest', files: ['jest.config.js', 'jest.config.cjs', 'jest.config.mjs', 'jest.config.ts', 'jest.config.json'] },
  { tool: 'vitest', files: ['vitest.config.js', 'vitest.config.ts', 'vitest.config.mjs'] },
  { tool: 'eslint', files: ['eslint.config.js', 'eslint.config.mjs', '.eslintrc.json', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.yml'] },
  { tool: 'prettier', files: ['.prettierrc', '.prettierrc.json', 'prettier.config.js', 'prettier.config.mjs'] },
];

export function analyzeBuildTooling(dir: string, targetMajor = 24): BuildToolingAnalysisReport {
  const absDir = path.resolve(dir);
  const detectedConfigs: Array<{ tool: string; file: string }> = [];
  const findings: ToolingConfigFinding[] = [];

  for (const spec of TOOL_FILES) {
    for (const f of spec.files) {
      const abs = path.join(absDir, f);
      if (!existsSync(abs)) continue;
      detectedConfigs.push({ tool: spec.tool, file: f });

      if (spec.tool === 'typescript') {
        const parsed = ts.parseConfigFileTextToJson(abs, readFileSync(abs, 'utf8'));
        if (parsed.error || !parsed.config || typeof parsed.config !== 'object') {
          findings.push({
            tool: 'typescript',
            file: f,
            status: 'warning',
            message: 'tsconfig.json has syntax errors and could not be parsed.',
            recommendedAction: 'Review tsconfig.json compilerOptions manually.',
          });
        } else {
          const co = (parsed.config as { compilerOptions?: { target?: string; module?: string; moduleResolution?: string } }).compilerOptions ?? {};
          if (co.target && /^es(?:3|5|6|2015|2016|2017|2018)$/i.test(co.target)) {
            findings.push({
              tool: 'typescript',
              file: f,
              status: 'warning',
              message: `compilerOptions.target "${co.target}" is older than ES2022 for Node ${targetMajor}.`,
              recommendedAction: 'Update compilerOptions.target to ES2022 or ES2023.',
            });
          }
          if (co.moduleResolution && co.moduleResolution.toLowerCase() === 'node') {
            findings.push({
              tool: 'typescript',
              file: f,
              status: 'warning',
              message: 'moduleResolution "node" (classic Node10) does not resolve package.json "exports" maps.',
              recommendedAction: 'Migrate moduleResolution to "NodeNext" or "Bundler" (or run nexus.cfg.tsconfig-nodenext).',
            });
          }
        }
      } else if (spec.tool === 'eslint' && f.startsWith('.eslintrc')) {
        findings.push({
          tool: 'eslint',
          file: f,
          status: 'warning',
          message: `Legacy ESLint rc file "${f}" detected.`,
          recommendedAction: 'Consider migrating to ESLint v9 flat config (eslint.config.mjs).',
        });
      } else if (spec.tool === 'babel') {
        const txt = readFileSync(abs, 'utf8');
        if (/['"]?node['"]?\s*:\s*['"]?(?:10|12|14|16)['"]?/i.test(txt)) {
          findings.push({
            tool: 'babel',
            file: f,
            status: 'warning',
            message: 'Babel targets pin an older Node.js version.',
            recommendedAction: `Update Babel targets to node: "${targetMajor}".`,
          });
        }
      } else if (spec.tool === 'webpack') {
        const txt = readFileSync(abs, 'utf8');
        if (/node\s*:\s*\{[^}]*(?:fs|crypto|buffer)\s*:/i.test(txt) || /CommonsChunkPlugin/.test(txt)) {
          findings.push({
            tool: 'webpack',
            file: f,
            status: 'warning',
            message: 'Webpack v4 polyfill/CommonsChunkPlugin patterns detected; may require --openssl-legacy-provider on Node 18+.',
            recommendedAction: 'Upgrade to Webpack 5+ with resolve.fallback instead of Node core polyfills.',
          });
        }
      } else if (spec.tool === 'vite' || spec.tool === 'rollup' || spec.tool === 'esbuild') {
        const txt = readFileSync(abs, 'utf8');
        const m = /target\s*:\s*['"]node(1[0246])['"]/i.exec(txt);
        if (m) {
          findings.push({
            tool: spec.tool,
            file: f,
            status: 'warning',
            message: `${spec.tool} target pins older Node ${m[1]}.`,
            recommendedAction: `Update target to "node${targetMajor}".`,
          });
        }
      } else if (spec.tool === 'jest' || spec.tool === 'vitest') {
        const txt = readFileSync(abs, 'utf8');
        if (/ts-jest/.test(txt) && /globals\s*:\s*\{\s*['"]ts-jest['"]/.test(txt)) {
          findings.push({
            tool: spec.tool,
            file: f,
            status: 'warning',
            message: 'Legacy ts-jest v28 globals configuration detected.',
            recommendedAction: 'Migrate ts-jest options into transform tuple for Jest 29/30.',
          });
        }
        if (/testEnvironment\s*:\s*['"]node['"]/.test(txt) && /--experimental-vm-modules/.test(txt)) {
          findings.push({
            tool: spec.tool,
            file: f,
            status: 'compatible',
            message: 'ESM VM modules flag detected.',
            recommendedAction: `Verify Node ${targetMajor} ESM test execution.`,
          });
        }
      } else if (spec.tool === 'prettier') {
        const txt = readFileSync(abs, 'utf8');
        if (/require\s*\(/.test(txt) && f.endsWith('.mjs')) {
          findings.push({
            tool: 'prettier',
            file: f,
            status: 'incompatible',
            message: 'CommonJS require() used inside .mjs Prettier config.',
            recommendedAction: 'Convert require() to ESM import or rename to .cjs.',
          });
        }
      }
    }
  }

  return {
    schema: 1,
    dir: absDir,
    targetMajor,
    detectedConfigs,
    findings,
  };
}
