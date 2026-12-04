/**
 * CLI registration for `nexus compat` sub-command group.
 *
 * Four sub-commands:
 *   nexus compat scan [dir] --from <n> --to <m> [--json]
 *   nexus compat explain <id>
 *   nexus compat plan [dir] --from <n> --to <m> [--json]
 *   nexus compat report [dir] --from <n> --to <m> --format <json|md> [--out <file>]
 *
 * All commands are read-only. No source files are modified.
 */

import path from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import type { CliContext } from '../core/cmd.js';
import { analyzeCompatibility } from '../compat/analyzer.js';
import { analyzeCompatibilityV2 } from '../compat/engine-v2.js';
import { getCompatKB } from '../compat/knowledge-base.js';
import type { CompatAnalysisResult } from '../compat/types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseFromTo(opts: { from?: string; to?: string }): { from: number; to: number } {
  const from = parseInt(opts.from ?? '', 10);
  const to = parseInt(opts.to ?? '', 10);
  if (isNaN(from) || from < 1) throw new Error('--from must be a positive integer (e.g. --from 18)');
  if (isNaN(to) || to <= from) throw new Error('--to must be an integer greater than --from (e.g. --to 24)');
  return { from, to };
}

function formatSummaryTable(result: CompatAnalysisResult): string {
  const { summary } = result;
  const lines: string[] = [
    `NEXUS Compatibility Report — Node ${result.fromMajor} → ${result.toMajor}`,
    `Directory : ${result.dir}`,
    `Generated : ${result.generatedAt}`,
    ``,
    `Risk Summary`,
    `  Critical     : ${summary.critical}`,
    `  High         : ${summary.high}`,
    `  Medium       : ${summary.medium}`,
    `  Low          : ${summary.low}`,
    `  Informational: ${summary.informational}`,
    ``,
    `  Auto-fixable : ${summary.autoFixable}`,
    `  Manual only  : ${summary.manualOnly}`,
    ``,
    `KB Rules applied: ${result.rules.length}`,
    `Recipes selected: ${result.recipes.length}`,
  ];

  if (summary.critical > 0 || summary.high > 0) {
    lines.push('');
    lines.push('⚠  Critical / High findings require attention before upgrade.');
  }

  return lines.join('\n');
}

function formatMdReport(result: CompatAnalysisResult): string {
  const { summary } = result;
  const rows = result.findings.map((f) => {
    const file = f.filePath ? `${f.filePath}:${f.line ?? ''}` : '(project-level)';
    const fix = f.autoFix ? '✅' : '—';
    const warn = f.evidence === 'second-hand' ? ' ⚠️' : '';
    return `| ${f.ruleId} | ${f.riskLevel} | ${f.severity} | ${file} | ${fix} | ${f.title.slice(0, 60)}${warn} |`;
  });

  return [
    `# NEXUS Compatibility Report`,
    ``,
    `**Transition**: Node ${result.fromMajor} → ${result.toMajor}`,
    `**Directory**: \`${result.dir}\``,
    `**Generated**: ${result.generatedAt}`,
    ``,
    `## Summary`,
    ``,
    `| Level | Count |`,
    `|---|---|`,
    `| Critical | ${summary.critical} |`,
    `| High | ${summary.high} |`,
    `| Medium | ${summary.medium} |`,
    `| Low | ${summary.low} |`,
    `| Informational | ${summary.informational} |`,
    `| **Auto-fixable** | ${summary.autoFixable} |`,
    `| Manual only | ${summary.manualOnly} |`,
    ``,
    `## Findings`,
    ``,
    `| Rule | Risk | Severity | Location | Auto-fix | Title |`,
    `|---|---|---|---|---|---|`,
    ...rows,
    ``,
    `## Recipes Available`,
    ``,
    result.recipes.map((r) => `- \`${r}\``).join('\n'),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export function registerCompat(ctx: CliContext): void {
  const compatCmd = ctx.program.command('compat').description('Node.js compatibility intelligence — scan, explain, plan, and report compatibility for a version transition.');

  // ---- nexus compat scan -------------------------------------------------
  ctx.withAudit(
    compatCmd
      .command('scan [dir]')
      .description(
        'Run a compatibility scan for a Node.js version transition. Combines KB rules and AST detection. ' +
        'Exit 0 = no critical/high, exit 1 = critical/high found, exit 2 = error.',
      )
      .option('--from <major>', 'Source Node.js major (e.g. 18)')
      .option('--to <major>', 'Target Node.js major (e.g. 24)')
      .option('--json', 'Output full JSON result instead of summary table')
      .option('--kb-only', 'Skip AST detection; KB rules only (faster)')
      .option('--v2', 'Use the v2 Compatibility Intelligence Engine (scanner + AST + deps + native)')
      .option('--type-aware', 'Enable TypeScript TypeChecker disambiguation (with --v2)'),
  ).action(async (dir: string | undefined, opts: { from?: string; to?: string; json?: boolean; kbOnly?: boolean; v2?: boolean; typeAware?: boolean }) => {
    await ctx.run(async () => {
      const { from, to } = parseFromTo(opts);
      const projectDir = path.resolve(dir ?? '.');
      if (opts.v2) {
        const v2 = await analyzeCompatibilityV2(projectDir, {
          fromMajor: from,
          targetMajor: to,
          typeAware: opts.typeAware === true,
        });
        const hasErrors = v2.findings.some((f) => f.severity === 'error' || f.severity === 'must-fix');
        if (opts.json) return { exitCode: hasErrors ? 1 : 0, stdout: v2 };
        const summary = [
          `NEXUS Compatibility v2 — Node ${v2.currentNode} -> ${v2.targetNode} (${v2.intermediateHops.map((h) => `${h.from}->${h.to}`).join(', ')})`,
          `Findings: ${v2.stats.totalFindings} (auto-fixable: ${v2.stats.autoFixableFindings}) in ${v2.stats.durationMs}ms`,
        ].join('\n');
        return { exitCode: hasErrors ? 1 : 0, stdoutText: summary + '\n' };
      }
      const result = await analyzeCompatibility(projectDir, from, to, { kbOnly: opts.kbOnly });

      const hasCriticalOrHigh = result.summary.critical > 0 || result.summary.high > 0;

      if (opts.json) {
        return { exitCode: hasCriticalOrHigh ? 1 : 0, stdout: result };
      }

      return {
        exitCode: hasCriticalOrHigh ? 1 : 0,
        stdoutText: formatSummaryTable(result) + '\n',
      };
    });
  });

  // ---- nexus compat explain ----------------------------------------------
  ctx.withAudit(
    compatCmd
      .command('explain <id>')
      .description(
        'Explain a compatibility rule by KB-nnn or NX-Rnnn ID. ' +
        'Exit 0 = found, exit 2 = not found.',
      )
      .option('--json', 'Output as JSON'),
  ).action(async (id: string, opts: { json?: boolean }) => {
    await ctx.run(async () => {
      const kb = getCompatKB();
      const rule = kb.explainRule(id);

      if (!rule) {
        return {
          exitCode: 2,
          stderr: [`Rule "${id}" not found. Use "nexus compat scan" to list applicable rules.`],
        };
      }

      const warning = kb.evidenceWarning(rule);

      if (opts.json) {
        return {
          exitCode: 0,
          stdout: { rule, warning },
        };
      }

      const lines: string[] = [
        `Rule    : ${rule.ruleId}`,
        `Title   : ${rule.title}`,
        `Category: ${rule.category}`,
        `Severity: ${rule.severity}`,
        `Scope   : ${rule.scope}${rule.introducedIn !== null ? ` (introduced in Node ${rule.introducedIn})` : ''}`,
        `Evidence: ${rule.evidence}`,
        `Auto-fix: ${rule.autoFixAvailable ? 'Yes' : 'No'}`,
        ``,
        `Action:`,
        rule.action,
        ``,
        `Sources:`,
        ...rule.sources.map((s) => `  ${s}`),
        ...(rule.detectRuleIds.length > 0 ? [``, `Detect rules: ${rule.detectRuleIds.join(', ')}`] : []),
        ...(warning ? [``, warning] : []),
      ];

      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  // ---- nexus compat plan -------------------------------------------------
  ctx.withAudit(
    compatCmd
      .command('plan [dir]')
      .description('Show an ordered, hop-by-hop compatibility migration plan for a Node.js version transition.')
      .option('--from <major>', 'Source Node.js major (e.g. 18)')
      .option('--to <major>', 'Target Node.js major (e.g. 24)')
      .option('--json', 'Output as JSON'),
  ).action(async (dir: string | undefined, opts: { from?: string; to?: string; json?: boolean }) => {
    await ctx.run(async () => {
      const { from, to } = parseFromTo(opts);
      const kb = getCompatKB();
      const rules = kb.getRules(from, to);

      // Group rules by introducedIn (hop), then continuous
      const byHop = new Map<number | null, typeof rules>();
      for (const rule of rules) {
        const key = rule.introducedIn;
        const existing = byHop.get(key) ?? [];
        existing.push(rule);
        byHop.set(key, existing);
      }

      if (opts.json) {
        const hops: Array<{ hop: number | 'continuous'; rules: typeof rules }> = [];
        for (let m = from + 1; m <= to; m++) {
          const hopRules = byHop.get(m) ?? [];
          if (hopRules.length > 0) hops.push({ hop: m, rules: hopRules });
        }
        const continuous = byHop.get(null) ?? [];
        if (continuous.length > 0) hops.push({ hop: 'continuous', rules: continuous });

        return {
          exitCode: 0,
          stdout: {
            schema: 1,
            fromMajor: from,
            toMajor: to,
            checkedOn: kb.checkedOn(),
            hops,
          },
        };
      }

      const lines: string[] = [
        `NEXUS Migration Plan — Node ${from} → ${to}`,
        `KB checked on: ${kb.checkedOn()}`,
        ``,
      ];

      for (let m = from + 1; m <= to; m++) {
        const hopRules = byHop.get(m) ?? [];
        if (hopRules.length === 0) continue;
        lines.push(`── Node ${m} ────────────────────────────────`);
        for (const r of hopRules) {
          const fix = r.autoFixAvailable ? '[auto-fix]' : '[manual]';
          lines.push(`  ${r.ruleId}  ${r.severity.padEnd(18)}  ${fix}  ${r.title}`);
        }
        lines.push('');
      }

      const continuous = byHop.get(null) ?? [];
      if (continuous.length > 0) {
        lines.push('── Continuous ──────────────────────────────');
        for (const r of continuous) {
          const fix = r.autoFixAvailable ? '[auto-fix]' : '[manual]';
          lines.push(`  ${r.ruleId}  ${r.severity.padEnd(18)}  ${fix}  ${r.title}`);
        }
        lines.push('');
      }

      lines.push(`Total: ${rules.length} rules`);

      return { exitCode: 0, stdoutText: lines.join('\n') + '\n' };
    });
  });

  // ---- nexus compat report -----------------------------------------------
  ctx.withAudit(
    compatCmd
      .command('report [dir]')
      .description('Generate a full compatibility report for a Node.js version transition.')
      .option('--from <major>', 'Source Node.js major (e.g. 18)')
      .option('--to <major>', 'Target Node.js major (e.g. 24)')
      .option('--format <format>', 'Output format: json or md', 'json')
      .option('--out <file>', 'Write report to file instead of stdout')
      .option('--kb-only', 'Skip AST detection; KB rules only'),
  ).action(async (dir: string | undefined, opts: { from?: string; to?: string; format?: string; out?: string; kbOnly?: boolean }) => {
    await ctx.run(async () => {
      const { from, to } = parseFromTo(opts);
      const projectDir = path.resolve(dir ?? '.');
      const result = await analyzeCompatibility(projectDir, from, to, { kbOnly: opts.kbOnly });

      const fmt = opts.format ?? 'json';

      let content: string;
      if (fmt === 'md') {
        content = formatMdReport(result);
      } else {
        content = JSON.stringify(result, null, 2);
      }

      if (opts.out) {
        const outPath = path.resolve(opts.out);
        mkdirSync(path.dirname(outPath), { recursive: true });
        writeFileSync(outPath, content, 'utf8');
        return {
          exitCode: 0,
          stderr: [`compat report written to ${outPath}`],
        };
      }

      return { exitCode: 0, stdoutText: content + '\n' };
    });
  });
}
