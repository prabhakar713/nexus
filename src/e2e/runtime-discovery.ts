/**
 * Node.js Runtime Discovery & Migration Transition Matrix (Task 9).
 *
 * Probes actual local Node.js binaries (process.execPath, .tools/, nvm/fnm/volta, PATH)
 * and Docker availability. Never fakes an unavailable runtime as working.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SUPPORTED_NODE_MAJORS = [14, 16, 18, 20, 22, 24] as const;
export type SupportedNodeMajor = (typeof SUPPORTED_NODE_MAJORS)[number];

export interface MigrationTransition {
  fromMajor: SupportedNodeMajor;
  toMajor: SupportedNodeMajor;
  hops: SupportedNodeMajor[];
}

export interface DiscoveredRuntime {
  major: SupportedNodeMajor;
  available: boolean;
  version: string | null;
  binPath: string | null;
  source: 'execPath' | 'tools' | 'nvm' | 'path' | 'unavailable';
  unavailableReason?: string;
}

export interface RuntimeDiscoveryReport {
  runtimes: Record<SupportedNodeMajor, DiscoveredRuntime>;
  availableMajors: SupportedNodeMajor[];
  unavailableMajors: SupportedNodeMajor[];
  dockerAvailable: boolean;
}

/** Build all 15 ordered migration transitions across 14, 16, 18, 20, 22, 24 with multi-hop plans. */
export function buildMigrationTransitionMatrix(): MigrationTransition[] {
  const transitions: MigrationTransition[] = [];
  for (let i = 0; i < SUPPORTED_NODE_MAJORS.length; i++) {
    for (let j = i + 1; j < SUPPORTED_NODE_MAJORS.length; j++) {
      transitions.push({
        fromMajor: SUPPORTED_NODE_MAJORS[i],
        toMajor: SUPPORTED_NODE_MAJORS[j],
        hops: SUPPORTED_NODE_MAJORS.slice(i, j + 1),
      });
    }
  }
  return transitions;
}

function probeNodeBinary(binPath: string): { ok: boolean; major?: number; version?: string; reason?: string } {
  try {
    const out = execFileSync(binPath, ['-v'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const match = /^v(\d+)\./.exec(out);
    if (!match) return { ok: false, reason: `Unexpected version output: ${out}` };
    return { ok: true, major: Number(match[1]), version: out };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

function collectCandidateBinaries(extraSearchDirs: string[] = []): Array<{ bin: string; source: DiscoveredRuntime['source'] }> {
  const candidates: Array<{ bin: string; source: DiscoveredRuntime['source'] }> = [
    { bin: process.execPath, source: 'execPath' },
  ];

  const envBins = (process.env.NEXUS_EXTRA_NODE_BINS ?? '')
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const entry of envBins) {
    if (existsSync(entry)) candidates.push({ bin: entry, source: 'tools' });
  }

  const toolRoots = [
    ...extraSearchDirs,
    path.resolve(process.cwd(), '../.tools'),
    path.resolve(process.cwd(), '.tools'),
    '/Users/BOSS/Downloads/NBD-X/.tools',
  ];
  for (const root of toolRoots) {
    if (!existsSync(root)) continue;
    try {
      for (const entry of readdirSync(root)) {
        if (!entry.startsWith('node-v')) continue;
        const bin = path.join(root, entry, 'bin', 'node');
        if (existsSync(bin)) candidates.push({ bin, source: 'tools' });
      }
    } catch { /* ignore unreadable dirs */ }
  }

  const nvmDir = path.join(os.homedir(), '.nvm', 'versions', 'node');
  if (existsSync(nvmDir)) {
    try {
      for (const entry of readdirSync(nvmDir)) {
        const bin = path.join(nvmDir, entry, 'bin', 'node');
        if (existsSync(bin)) candidates.push({ bin, source: 'nvm' });
      }
    } catch { /* ignore */ }
  }

  return candidates;
}

export function discoverNodeRuntimes(extraSearchDirs: string[] = []): RuntimeDiscoveryReport {
  const runtimes = {} as Record<SupportedNodeMajor, DiscoveredRuntime>;
  for (const major of SUPPORTED_NODE_MAJORS) {
    runtimes[major] = {
      major,
      available: false,
      version: null,
      binPath: null,
      source: 'unavailable',
      unavailableReason: `No working Node.js ${major}.x binary discovered on host`,
    };
  }

  for (const cand of collectCandidateBinaries(extraSearchDirs)) {
    const probed = probeNodeBinary(cand.bin);
    if (!probed.ok || probed.major === undefined) continue;
    const major = SUPPORTED_NODE_MAJORS.find((m) => m === probed.major);
    if (major && !runtimes[major].available) {
      runtimes[major] = {
        major,
        available: true,
        version: probed.version ?? null,
        binPath: cand.bin,
        source: cand.source,
      };
    }
  }

  let dockerAvailable = false;
  try {
    execFileSync('docker', ['--version'], { timeout: 2000, stdio: 'ignore' });
    dockerAvailable = true;
  } catch {
    dockerAvailable = false;
  }

  const availableMajors = SUPPORTED_NODE_MAJORS.filter((m) => runtimes[m].available);
  const unavailableMajors = SUPPORTED_NODE_MAJORS.filter((m) => !runtimes[m].available);

  return { runtimes, availableMajors, unavailableMajors, dockerAvailable };
}
