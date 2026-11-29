/**
 * Build System & Tooling Configuration Analyzer (Phase 5).
 *
 * Audits tsconfig.json, Babel, Webpack, Vite, Rollup, esbuild, Jest, Vitest,
 * ESLint, and Prettier configurations for Node 20/22/24 compatibility issues.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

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
        try {
          const raw = JSON.parse(readFileSync(abs, 'utf8')) as {
            compilerOptions?: { target?: string; module?: string; moduleResolution?: string };
          };
          const co = raw.compilerOptions ?? {};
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
              recommendedAction: 'Migrate moduleResolution to "NodeNext" or "Bundler".',
            });
          }
        } catch {
          findings.push({
            tool: 'typescript',
            file: f,
            status: 'warning',
            message: 'tsconfig.json could not be parsed as strict JSON (may contain comments/trailing commas).',
            recommendedAction: 'Review tsconfig.json compilerOptions manually.',
          });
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
