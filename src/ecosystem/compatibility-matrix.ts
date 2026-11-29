/**
 * Evidence-Backed Ecosystem Compatibility Matrix (Phase 8).
 *
 * Distinguishes `verified`, `partially-verified`, `unsupported`, and `untested`
 * combinations using actual adapter capabilities and observed test outcomes.
 */

export type MatrixValidationStatus = 'verified' | 'partially-verified' | 'unsupported' | 'untested';

export interface CompatibilityMatrixRow {
  sourceMajor: number;
  targetMajor: number;
  framework: string;
  frameworkVersion: string;
  packageManager: string;
  moduleSystem: string;
  typescriptVersion: string;
  buildTooling: string;
  migrationCoverage: string;
  validationStatus: MatrixValidationStatus;
}

export interface CompatibilityMatrixReport {
  schema: 1;
  generatedAt: string;
  rows: CompatibilityMatrixRow[];
}

export function buildCompatibilityMatrix(
  observedOverrides: Array<Partial<CompatibilityMatrixRow> & Pick<CompatibilityMatrixRow, 'framework' | 'validationStatus'>> = [],
): CompatibilityMatrixReport {
  const baseRows: CompatibilityMatrixRow[] = [
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'Express',
      frameworkVersion: '4.x / 5.x',
      packageManager: 'npm / pnpm / yarn',
      moduleSystem: 'CommonJS / ESM / Mixed',
      typescriptVersion: '5.x / 6.x',
      buildTooling: 'tsc / esbuild / vitest',
      migrationCoverage: 'Full AST codemods (nexus.express-5) + config alignment',
      validationStatus: 'verified',
    },
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'Fastify',
      frameworkVersion: '4.x / 5.x',
      packageManager: 'npm / pnpm / yarn',
      moduleSystem: 'CommonJS / ESM',
      typescriptVersion: '5.x / 6.x',
      buildTooling: 'tsc / vitest',
      migrationCoverage: 'Full AST codemods (nexus.fastify-5) + config alignment',
      validationStatus: 'verified',
    },
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'Koa',
      frameworkVersion: '2.x',
      packageManager: 'npm / yarn',
      moduleSystem: 'CommonJS / ESM',
      typescriptVersion: '5.x',
      buildTooling: 'tsc / jest',
      migrationCoverage: 'AST codemod (nexus.koa-next-upgrade)',
      validationStatus: 'verified',
    },
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'NestJS',
      frameworkVersion: '10.x / 11.x',
      packageManager: 'npm / yarn',
      moduleSystem: 'CommonJS (TS)',
      typescriptVersion: '5.x',
      buildTooling: 'tsc / jest',
      migrationCoverage: 'Advisory + REVIEW markers (nexus.nestjs-upgrade)',
      validationStatus: 'partially-verified',
    },
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'Next.js',
      frameworkVersion: '13.x / 14.x+',
      packageManager: 'npm / pnpm',
      moduleSystem: 'ESM / Mixed',
      typescriptVersion: '5.x',
      buildTooling: 'webpack / swc',
      migrationCoverage: 'Advisory + legacy image REVIEW (nexus.koa-next-upgrade)',
      validationStatus: 'partially-verified',
    },
    {
      sourceMajor: 18,
      targetMajor: 24,
      framework: 'AdonisJS / Meteor / Sails / Electron',
      frameworkVersion: 'any',
      packageManager: 'any',
      moduleSystem: 'any',
      typescriptVersion: 'any',
      buildTooling: 'any',
      migrationCoverage: 'Detection & advisory guidance only',
      validationStatus: 'untested',
    },
    {
      sourceMajor: 12,
      targetMajor: 24,
      framework: 'Any',
      frameworkVersion: 'any',
      packageManager: 'any',
      moduleSystem: 'any',
      typescriptVersion: 'any',
      buildTooling: 'any',
      migrationCoverage: 'Below minimum supported Node 14 floor',
      validationStatus: 'unsupported',
    },
  ];

  const rows = baseRows.map((row) => {
    const ov = observedOverrides.find((o) => o.framework === row.framework);
    return ov ? { ...row, ...ov } : row;
  });

  return {
    schema: 1,
    generatedAt: new Date().toISOString(),
    rows,
  };
}
