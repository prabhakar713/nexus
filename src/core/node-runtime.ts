import { readFileSync } from 'node:fs';

export const NODE_RUNTIME_KIND = 'org.openrewrite.javascript.marker.NodeRuntime' as const;

export interface NodeRuntime {
  readonly kind: typeof NODE_RUNTIME_KIND;
  readonly nodeVersion: string;
  readonly os: string;
  readonly cpu: string;
  readonly libc?: string;
  readonly packageManager?: string;
  readonly packageManagerVersion?: string;
}

function detectLinuxLibc(platform: NodeJS.Platform): string | undefined {
  if (platform !== 'linux') return undefined;
  try {
    const maps = readFileSync('/proc/self/maps', 'utf8');
    if (maps.includes('musl')) return 'musl';
    if (maps.includes('libc')) return 'glibc';
  } catch {
    return undefined;
  }
  return undefined;
}

export function captureNodeRuntime(opts: { packageManager?: string; packageManagerVersion?: string } = {}): NodeRuntime {
  const libc = detectLinuxLibc(process.platform);
  return {
    kind: NODE_RUNTIME_KIND,
    nodeVersion: process.version,
    os: process.platform,
    cpu: process.arch,
    ...(libc ? { libc } : {}),
    ...(opts.packageManager ? { packageManager: opts.packageManager } : {}),
    ...(opts.packageManagerVersion ? { packageManagerVersion: opts.packageManagerVersion } : {}),
  };
}
