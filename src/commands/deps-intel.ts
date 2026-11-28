import type { CommandResult } from '../core/cmd.js';
import { checkAdvisories } from '../core/advisories.js';
import { checkLicences } from '../licences/index.js';
import { buildUpdatePlan } from '../leap/update-plan.js';
import { assertProjectDir } from '../core/project-dir.js';
import { redactSecrets } from '../core/egress.js';

export function cmdAdvisories(projectDir: string, opts: { db: string; vexOut?: string; failOnCritical?: boolean }): CommandResult {
  try {
    assertProjectDir(projectDir);
    const res = checkAdvisories(projectDir, opts.db, { vexOut: opts.vexOut });
    const hasCritical = res.matches.some((m) => m.severity === 'critical');
    return {
      exitCode: opts.failOnCritical && hasCritical ? 1 : 0,
      stdout: res,
      summary: {},
    };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}

export function cmdLicences(projectDir: string, opts: { policy?: string }): CommandResult {
  try {
    assertProjectDir(projectDir);
    const res = checkLicences(projectDir, opts.policy);
    return {
      exitCode: res.ok ? 0 : 1,
      stdout: res,
      summary: {},
    };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}

export function cmdUpdatePlan(projectDir: string, opts: { catalog: string; now?: string }): CommandResult {
  try {
    assertProjectDir(projectDir);
    const res = buildUpdatePlan(projectDir, opts.catalog, opts.now);
    return { exitCode: 0, stdout: res, summary: {} };
  } catch (e) {
    return { exitCode: 2, stderr: [redactSecrets(e instanceof Error ? e.message : String(e))], summary: {} };
  }
}
