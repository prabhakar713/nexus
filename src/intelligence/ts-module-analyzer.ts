/**
 * TypeScript & CommonJS/ESM Module-System Analyzer (Phase 4 Stage 2).
 *
 * Inspects tsconfig.json and package.json together to identify compiler,
 * moduleResolution, conditional exports, and CJS/ESM interop risks for Node 24.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface TsModuleFinding {
  id: string;
  severity: 'must-fix' | 'requires-testing' | 'recommended';
  file: string;
  line: number;
  title: string;
  evidence: string;
  recommendedFix: string;
  automationAvailable: boolean;
  recipeId?: string;
}

export interface TsModuleReport {
  schema: 1;
  dir: string;
  tsconfigFound: boolean;
  packageType: 'module' | 'commonjs' | 'unspecified';
  moduleResolution: string | null;
  tsModule: string | null;
  tsTarget: string | null;
  findings: TsModuleFinding[];
}

export function analyzeTypeScriptAndModules(dir: string, toMajor = 24): TsModuleReport {
  const absDir = path.resolve(dir);
  const pkgPath = path.join(absDir, 'package.json');
  const tsconfigPath = path.join(absDir, 'tsconfig.json');

  let packageType: TsModuleReport['packageType'] = 'unspecified';
  let hasExports = false;
  let typesNodeRange: string | null = null;
  const findings: TsModuleFinding[] = [];

  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        type?: string;
        exports?: unknown;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.type === 'module') packageType = 'module';
      else if (pkg.type === 'commonjs') packageType = 'commonjs';
      hasExports = Boolean(pkg.exports);
      typesNodeRange = pkg.devDependencies?.['@types/node'] ?? pkg.dependencies?.['@types/node'] ?? null;
    } catch {
      // ignore malformed package.json
    }
  }

  if (typesNodeRange && !/\^?(22|24)\b/.test(typesNodeRange)) {
    findings.push({
      id: 'TS-001',
      severity: 'recommended',
      file: 'package.json',
      line: 1,
      title: `@types/node (${typesNodeRange}) predates Node ${toMajor}`,
      evidence: `package.json declares "@types/node": "${typesNodeRange}"`,
      recommendedFix: `Upgrade @types/node to ^${toMajor}.0.0 and run tsc --noEmit.`,
      automationAvailable: false,
    });
  }

  let tsconfigFound = false;
  let moduleResolution: string | null = null;
  let tsModule: string | null = null;
  let tsTarget: string | null = null;

  if (existsSync(tsconfigPath)) {
    tsconfigFound = true;
    try {
      const raw = readFileSync(tsconfigPath, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      const tsc = JSON.parse(raw) as {
        compilerOptions?: {
          module?: string;
          moduleResolution?: string;
          target?: string;
        };
      };
      const co = tsc.compilerOptions ?? {};
      moduleResolution = co.moduleResolution ?? null;
      tsModule = co.module ?? null;
      tsTarget = co.target ?? null;

      if (moduleResolution && /^(node|node10)$/i.test(moduleResolution)) {
        findings.push({
          id: 'TS-002',
          severity: 'requires-testing',
          file: 'tsconfig.json',
          line: 1,
          title: `Legacy TypeScript moduleResolution "${moduleResolution}"`,
          evidence: `tsconfig.json compilerOptions.moduleResolution="${moduleResolution}"${hasExports ? ' with package.json exports map' : ''}`,
          recommendedFix: 'Update compilerOptions.moduleResolution to "NodeNext" (or "Bundler" if bundled) to respect package.json conditional exports.',
          automationAvailable: true,
          recipeId: 'nexus.tsconfig-nodenext',
        });
      }

      if (packageType === 'module' && tsModule && /^(commonjs|umd|amd)$/i.test(tsModule)) {
        findings.push({
          id: 'TS-003',
          severity: 'must-fix',
          file: 'tsconfig.json',
          line: 1,
          title: `Mismatched module system: package.json "type":"module" with tsconfig module="${tsModule}"`,
          evidence: `package.json type="module" conflicts with tsconfig.json compilerOptions.module="${tsModule}"`,
          recommendedFix: 'Set tsconfig.json compilerOptions.module to "NodeNext" and moduleResolution to "NodeNext".',
          automationAvailable: false,
        });
      }
    } catch {
      // ignore non-JSON tsconfig
    }
  }

  return {
    schema: 1,
    dir: absDir,
    tsconfigFound,
    packageType,
    moduleResolution,
    tsModule,
    tsTarget,
    findings,
  };
}
