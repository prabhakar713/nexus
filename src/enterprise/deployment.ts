/**
 * Production Deployment Readiness & Staged Rollout Checklist (Prompt 6 Sections 11 & 12).
 *
 * Reuses scanProject() to inspect Docker, Compose, K8s/OpenShift, PM2, systemd,
 * CI/CD workflows, and runtime pins without duplicating config parsing.
 */

import path from 'node:path';
import { scanProject, type ScanReport } from '../scanner/index.js';

export interface DeploymentSurface {
  kind: 'container' | 'orchestrator' | 'process-manager' | 'ci-cd' | 'runtime-pin';
  file: string;
  detail: string;
}

export interface DeploymentReadinessReport {
  schema: 1;
  dir: string;
  targetMajor: number;
  surfaces: DeploymentSurface[];
  ec2VmChecklist: string[];
  containerChecklist: string[];
  stagedRolloutPlan: Array<{ stage: number; environment: string; gate: string }>;
}

export async function assessDeploymentReadiness(dir: string, targetMajor = 24): Promise<DeploymentReadinessReport> {
  const absDir = path.resolve(dir);
  const scan: ScanReport = await scanProject(absDir);
  const surfaces: DeploymentSurface[] = [];

  for (const nv of scan.nodeVersions) {
    const kind: DeploymentSurface['kind'] =
      nv.kind === 'dockerfile' || nv.kind === 'compose' ? 'container'
      : nv.kind === 'k8s' ? 'orchestrator'
      : 'runtime-pin';
    surfaces.push({ kind, file: nv.file, detail: `${nv.kind}: declared "${nv.declared}"` });
  }

  for (const ci of scan.ci) {
    surfaces.push({ kind: 'ci-cd', file: ci.file, detail: `${ci.kind}: versions [${ci.versions.join(', ')}]` });
  }

  for (const pm of scan.processManagers) {
    surfaces.push({
      kind: 'process-manager',
      file: pm.file,
      detail: `${pm.kind}${pm.interpreter ? ` (interpreter: ${pm.interpreter})` : ''}${pm.usesNvm ? ' [uses nvm]' : ''}`,
    });
  }

  const ec2VmChecklist: string[] = [];
  if (scan.processManagers.length > 0 || surfaces.every((s) => s.kind !== 'container')) {
    ec2VmChecklist.push(
      `Install Node.js ${targetMajor}.x LTS binary on target EC2/VM (or update nvm alias).`,
      'Update PM2 ecosystem interpreter / systemd ExecStart & Environment=PATH before restart.',
      'Verify graceful SIGTERM/SIGINT shutdown drain and health-check endpoint (/healthz) on staging VM.',
      'Recompile or verify native addons on the exact target OS/CPU architecture.',
    );
  }

  const containerChecklist: string[] = [];
  if (surfaces.some((s) => s.kind === 'container' || s.kind === 'orchestrator')) {
    containerChecklist.push(
      `Update base image FROM node:${targetMajor}-alpine / slim (pin digest for production).`,
      'Verify K8s/OpenShift livenessProbe, readinessProbe, and memory limits under Node 24.',
      'Run container image vulnerability scan before promoting from QA to Staging.',
    );
  }

  const stagedRolloutPlan = [
    { stage: 1, environment: 'Development', gate: 'Dry-run diff + syntax/type/unit tests pass' },
    { stage: 2, environment: 'Integration', gate: 'Dependency & lockfile validation + characterization tests pass' },
    { stage: 3, environment: 'QA', gate: 'Runtime startup, graceful shutdown, and API contract tests pass' },
    { stage: 4, environment: 'Staging', gate: 'Canary soak with OpenSSL 3 / TLS & DB pool telemetry verified' },
    { stage: 5, environment: 'Canary', gate: 'Zero elevated 5xx, ECONNRESET, or memory growth over baseline' },
    { stage: 6, environment: 'Production Approval', gate: 'Explicit domain-owner + security sign-off & rollback manifest archived' },
  ];

  return {
    schema: 1,
    dir: absDir,
    targetMajor,
    surfaces,
    ec2VmChecklist,
    containerChecklist,
    stagedRolloutPlan,
  };
}
