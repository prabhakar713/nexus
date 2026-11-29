import { readFileSync } from 'node:fs';

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(raw) as { version?: unknown };
    if (typeof pkg.version === 'string' && pkg.version.length > 0) return pkg.version;
  } catch {
    // Fallback if package.json is unavailable in an exotic bundle layout.
  }
  return '0.2.3';
}

/** The NEXUS version. Always matches package.json "version" (checked by test/exit-codes.test.ts). */
export const NEXUS_VERSION: string = readPackageVersion();
