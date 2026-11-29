/**
 * Version-Independent Node.js Release & Transition Intelligence Model (Phase 10 Stage B).
 */

import { z } from 'zod';
import { resolveDeclared } from '../core/node-version.js';

export const NodeSupportStatusSchema = z.enum(['eol', 'maintenance-lts', 'active-lts', 'current', 'upcoming']);
export type NodeSupportStatus = z.infer<typeof NodeSupportStatusSchema>;

export const NodeReleaseMetadataSchema = z.object({
  major: z.number().int().min(10).max(30),
  latestMinor: z.string(),
  codename: z.string(),
  status: NodeSupportStatusSchema,
  eolDate: z.string(),
  v8: z.string(),
  libuv: z.string(),
  openssl: z.string(),
  npm: z.string(),
  defaultModuleSystem: z.enum(['commonjs', 'commonjs-with-require-esm']),
  supportedPlatforms: z.array(z.string()).min(1),
  supportedArchitectures: z.array(z.string()).min(1),
  highlights: z.array(z.string()),
});

export type NodeReleaseMetadata = z.infer<typeof NodeReleaseMetadataSchema>;

export const NODE_RELEASE_CATALOG: Record<number, NodeReleaseMetadata> = {
  14: {
    major: 14,
    latestMinor: '14.21.3',
    codename: 'Fermium',
    status: 'eol',
    eolDate: '2023-04-30',
    v8: '8.4',
    libuv: '1.40.0',
    openssl: '1.1.1',
    npm: '6.14.18',
    defaultModuleSystem: 'commonjs',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['Optional chaining / nullish coalescing', 'ESM unflagged (experimental warnings)'],
  },
  16: {
    major: 16,
    latestMinor: '16.20.2',
    codename: 'Gallium',
    status: 'eol',
    eolDate: '2023-09-11',
    v8: '9.4',
    libuv: '1.42.0',
    openssl: '1.1.1',
    npm: '8.19.4',
    defaultModuleSystem: 'commonjs',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['Apple Silicon arm64 native builds', 'Timers Promises API', 'npm v7/v8 workspaces'],
  },
  18: {
    major: 18,
    latestMinor: '18.20.8',
    codename: 'Hydrogen',
    status: 'eol',
    eolDate: '2025-04-30',
    v8: '10.2',
    libuv: '1.44.2',
    openssl: '3.0.x',
    npm: '10.8.2',
    defaultModuleSystem: 'commonjs',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['OpenSSL 3.0 default', 'Global fetch & Web Streams', 'node:test runner'],
  },
  20: {
    major: 20,
    latestMinor: '20.19.0',
    codename: 'Iron',
    status: 'maintenance-lts',
    eolDate: '2026-04-30',
    v8: '11.3',
    libuv: '1.46.0',
    openssl: '3.0.x',
    npm: '10.8.2',
    defaultModuleSystem: 'commonjs',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['Experimental Permission Model', 'Stable node:test', 'RSA-PSS keygen options tightened'],
  },
  22: {
    major: 22,
    latestMinor: '22.14.0',
    codename: 'Jod',
    status: 'active-lts',
    eolDate: '2027-04-30',
    v8: '12.4',
    libuv: '1.48.0',
    openssl: '3.0.x',
    npm: '10.9.2',
    defaultModuleSystem: 'commonjs-with-require-esm',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['require(esm) support', 'Import Attributes (with)', 'util.isArray/SlowBuffer/process.assert deprecation/removal prep'],
  },
  24: {
    major: 24,
    latestMinor: '24.0.0',
    codename: 'Krypton',
    status: 'current',
    eolDate: '2028-04-30',
    v8: '13.6',
    libuv: '1.50.0',
    openssl: '3.5.x',
    npm: '11.x',
    defaultModuleSystem: 'commonjs-with-require-esm',
    supportedPlatforms: ['linux', 'darwin', 'win32'],
    supportedArchitectures: ['x64', 'arm64'],
    highlights: ['URLPattern global', 'TypeScript type-stripping', 'Removed SlowBuffer, fs.F_OK/R_OK, Dirent.path, non-new crypto/fs ctors'],
  },
};

export interface VersionTransitionAssessment {
  supported: boolean;
  sourceMajor: number | null;
  targetMajor: number | null;
  sourceRelease?: NodeReleaseMetadata;
  targetRelease?: NodeReleaseMetadata;
  intermediateMajors: number[];
  runtimeDeltas: {
    v8Changed: boolean;
    opensslMajorChanged: boolean;
    npmMajorChanged: boolean;
    libuvChanged: boolean;
  };
  constraints: string[];
  unsupportedReason?: string;
}

export function resolveVersionTransition(
  sourceInput: number | string,
  targetInput: number | string,
): VersionTransitionAssessment {
  const src = typeof sourceInput === 'number' ? sourceInput : resolveDeclared(sourceInput).major;
  const dst = typeof targetInput === 'number' ? targetInput : resolveDeclared(targetInput).major;

  if (src === null || dst === null || !Number.isInteger(src) || !Number.isInteger(dst)) {
    return {
      supported: false,
      sourceMajor: src,
      targetMajor: dst,
      intermediateMajors: [],
      runtimeDeltas: { v8Changed: false, opensslMajorChanged: false, npmMajorChanged: false, libuvChanged: false },
      constraints: [],
      unsupportedReason: 'Unable to resolve concrete source or target Node.js major version.',
    };
  }
  if (dst <= src) {
    return {
      supported: false,
      sourceMajor: src,
      targetMajor: dst,
      intermediateMajors: [],
      runtimeDeltas: { v8Changed: false, opensslMajorChanged: false, npmMajorChanged: false, libuvChanged: false },
      constraints: [],
      unsupportedReason: `Target Node.js ${dst} must be greater than source Node.js ${src} (downgrades are unsupported).`,
    };
  }

  const sourceRelease = NODE_RELEASE_CATALOG[src];
  const targetRelease = NODE_RELEASE_CATALOG[dst];
  if (!sourceRelease || !targetRelease) {
    return {
      supported: false,
      sourceMajor: src,
      targetMajor: dst,
      sourceRelease,
      targetRelease,
      intermediateMajors: [],
      runtimeDeltas: { v8Changed: false, opensslMajorChanged: false, npmMajorChanged: false, libuvChanged: false },
      constraints: [],
      unsupportedReason: `Unsupported Node.js version transition ${src} -> ${dst} (supported catalog: 14, 16, 18, 20, 22, 24).`,
    };
  }

  const intermediateMajors = Object.keys(NODE_RELEASE_CATALOG)
    .map(Number)
    .filter((m) => m > src && m <= dst)
    .sort((a, b) => a - b);

  const constraints: string[] = [];
  if (sourceRelease.status === 'eol') {
    constraints.push(`Source Node.js ${src} reached EOL on ${sourceRelease.eolDate}.`);
  }
  const opensslMajorChanged = sourceRelease.openssl.split('.')[0] !== targetRelease.openssl.split('.')[0];
  if (opensslMajorChanged) {
    constraints.push(`OpenSSL major upgrade (${sourceRelease.openssl} -> ${targetRelease.openssl}); verify TLS/crypto & legacy providers.`);
  }
  const npmMajorChanged = sourceRelease.npm.split('.')[0] !== targetRelease.npm.split('.')[0];
  if (npmMajorChanged) {
    constraints.push(`npm major upgrade (${sourceRelease.npm} -> ${targetRelease.npm}); verify lockfile and lifecycle scripts.`);
  }

  return {
    supported: true,
    sourceMajor: src,
    targetMajor: dst,
    sourceRelease,
    targetRelease,
    intermediateMajors,
    runtimeDeltas: {
      v8Changed: sourceRelease.v8 !== targetRelease.v8,
      opensslMajorChanged,
      npmMajorChanged,
      libuvChanged: sourceRelease.libuv !== targetRelease.libuv,
    },
    constraints,
  };
}
