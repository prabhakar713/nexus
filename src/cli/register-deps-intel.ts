import type { CliContext } from '../core/cmd.js';
import { cmdAdvisories, cmdLicences, cmdUpdatePlan } from '../commands/deps-intel.js';

export function registerDepsIntel(ctx: CliContext): void {
  ctx.withAudit(
    ctx.program
      .command('advisories <projectDir>')
      .description('Match locked dependencies against an offline OSV advisory DB and optionally emit CycloneDX 1.5 VEX.')
      .requiredOption('--db <file>', 'offline OSV JSON database path')
      .option('--vex-out <file>', 'write CycloneDX 1.5 VEX JSON to this file')
      .option('--fail-on-critical', 'exit 1 when critical vulnerabilities match'),
  ).action((projectDir: string, opts: { db: string; vexOut?: string; failOnCritical?: boolean }) => ctx.run(() => cmdAdvisories(projectDir, opts)));

  ctx.withAudit(
    ctx.program
      .command('licences <projectDir>')
      .description('Check locked package SPDX licences against an allow/deny policy JSON file (exit 1 on violation).')
      .option('--policy <file>', 'licence policy JSON ({ allow?, deny?, warnUnknown? })'),
  ).action((projectDir: string, opts: { policy?: string }) => ctx.run(() => cmdLicences(projectDir, opts)));

  ctx.withAudit(
    ctx.program
      .command('update-plan <projectDir>')
      .description('Build an offline Renovate-style grouped dependency update plan from a LEAP catalog export.')
      .requiredOption('--catalog <file>', 'offline LEAP catalog JSON file')
      .option('--now <iso>', 'override plan timestamp'),
  ).action((projectDir: string, opts: { catalog: string; now?: string }) => ctx.run(() => cmdUpdatePlan(projectDir, opts)));
}
