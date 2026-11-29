/**
 * Gated Dependency Plan Apply & Lockfile Regeneration (Prompt 5 & 6).
 *
 * Dry-run by default. Refuses to write if approval gates exist without `approve: true`.
 * Never executes package lifecycle scripts (`--ignore-scripts`).
 */

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { writeAtomic } from '../core/safe-write.js';
import { createRollbackManifest } from '../enterprise/rollback.js';
import type { DepsUpgradePlan } from './planner.js';

export type NpmExecFn = (args: string[], cwd: string) => { status: number | null; stdout: string; stderr: string };

export interface ApplyDepsOptions {
  write?: boolean;
  approve?: boolean;
  regenerateLockfile?: boolean;
  rollbackOutDir?: string;
  execNpm?: NpmExecFn;
}

export interface ApplyDepsResult {
  schema: 1;
  dir: string;
  mode: 'dry-run' | 'write';
  refused: boolean;
  refusalReason?: string;
  updatedManifest: boolean;
  regeneratedLockfile: boolean;
  rollbackManifestPath?: string;
  proposedEnginesNode: string;
  proposedDependencies: Record<string, string>;
}

import { resolveSpawn } from '../core/spawn.js';

function detectPm(dir: string): 'pnpm' | 'yarn' | 'npm' {
  if (existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

function defaultPmExec(pm: 'pnpm' | 'yarn' | 'npm', args: string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const spec = resolveSpawn(pm, args);
  const res = spawnSync(spec.command, spec.args, { cwd, encoding: 'utf8', timeout: 60_000, shell: false });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

export function applyDependencyPlan(dir: string, plan: DepsUpgradePlan, opts: ApplyDepsOptions = {}): ApplyDepsResult {
  const absDir = path.resolve(dir);
  const mode = opts.write ? 'write' : 'dry-run';

  if (mode === 'write' && plan.approvalGates.length > 0 && !opts.approve) {
    return {
      schema: 1,
      dir: absDir,
      mode,
      refused: true,
      refusalReason: `Approval required for ${plan.approvalGates.length} gate(s). Re-run with --approve to apply.`,
      updatedManifest: false,
      regeneratedLockfile: false,
      proposedEnginesNode: plan.dryRunManifestPatch.enginesNode,
      proposedDependencies: plan.dryRunManifestPatch.proposedDependencies,
    };
  }

  let updatedManifest = false;
  let regeneratedLockfile = false;
  let rollbackManifestPath: string | undefined;

  if (mode === 'write') {
    const pkgPath = path.join(absDir, 'package.json');
    if (existsSync(pkgPath)) {
      const beforeBuf = readFileSync(pkgPath);
      const pkg = JSON.parse(beforeBuf.toString('utf8')) as Record<string, unknown>;
      pkg.engines = { ...((pkg.engines as Record<string, string> | undefined) ?? {}), node: plan.dryRunManifestPatch.enginesNode };

      const deps = (pkg.dependencies as Record<string, string> | undefined) ?? {};
      const devDeps = (pkg.devDependencies as Record<string, string> | undefined) ?? {};
      for (const [name, target] of Object.entries(plan.dryRunManifestPatch.proposedDependencies)) {
        if (name in deps) deps[name] = target;
        else if (name in devDeps) devDeps[name] = target;
      }
      if (Object.keys(deps).length > 0) pkg.dependencies = deps;
      if (Object.keys(devDeps).length > 0) pkg.devDependencies = devDeps;

      const afterBuf = Buffer.from(JSON.stringify(pkg, null, 2) + '\n', 'utf8');
      if (opts.rollbackOutDir) {
        const rb = createRollbackManifest(`deps-${Date.now()}`, absDir, [{ rel: 'package.json', before: beforeBuf, after: afterBuf }], opts.rollbackOutDir);
        rollbackManifestPath = rb.manifestPath;
      }
      writeAtomic(pkgPath, afterBuf);
      updatedManifest = true;
    }

    if (opts.regenerateLockfile) {
      const pm = detectPm(absDir);
      const args =
        pm === 'pnpm' ? ['install', '--lockfile-only', '--ignore-scripts']
        : pm === 'yarn' ? ['install', '--mode=skip-build']
        : ['install', '--package-lock-only', '--ignore-scripts'];
      const r = opts.execNpm ? opts.execNpm(args, absDir) : defaultPmExec(pm, args, absDir);
      regeneratedLockfile = r.status === 0;
    }
  }

  return {
    schema: 1,
    dir: absDir,
    mode,
    refused: false,
    updatedManifest,
    regeneratedLockfile,
    ...(rollbackManifestPath ? { rollbackManifestPath } : {}),
    proposedEnginesNode: plan.dryRunManifestPatch.enginesNode,
    proposedDependencies: plan.dryRunManifestPatch.proposedDependencies,
  };
}
