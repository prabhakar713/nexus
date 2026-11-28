import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DetectReport, UnprovenSite } from '../detect/index.js';
import { ALL_RULES, ruleById, type RuleMeta, type Severity } from '../detect/rules.js';
import { NEXUS_VERSION } from './version.js';
import { redactSecrets } from './egress.js';
import { unprovenCodeOf, unprovenFor } from './error-catalogue.js';
import { assignFingerprints, type FingerprintedItem } from './fingerprint.js';
import type { Confidence } from './confidence.js';

export const SARIF_SCHEMA = 'https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json';

type SarifLevel = 'error' | 'warning' | 'note';

export function severityToSarifLevel(severity: Severity | 'warning', confidence: Confidence): SarifLevel {
  if (confidence !== 'SAFE') return 'warning';
  if (severity === 'must-fix') return 'error';
  if (severity === 'requires-testing') return 'warning';
  return 'note';
}

function unprovenMessage(reason: UnprovenSite['reason']): string {
  const code = unprovenCodeOf(reason);
  const entry = code ? unprovenFor(code) : undefined;
  return entry ? `${entry.title}. ${entry.why}` : `NEXUS could not resolve this site (${reason}).`;
}

function ruleIndexMap(): Map<string, RuleMeta> {
  return new Map(ALL_RULES.map((r) => [r.id, r]));
}

function sarifRulesFor(items: readonly FingerprintedItem[]): Array<Record<string, unknown>> {
  const byId = ruleIndexMap();
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];

  for (const r of ALL_RULES) {
    seen.add(r.id);
    const fullRule = ruleById(r.id);
    out.push({
      id: r.id,
      name: r.id,
      shortDescription: { text: redactSecrets(r.message.slice(0, 140)) },
      fullDescription: { text: redactSecrets(r.message) },
      ...(r.source ? { helpUri: r.source } : {}),
      defaultConfiguration: { level: severityToSarifLevel(r.severity, 'SAFE') },
      properties: { severity: r.severity, sinceMajor: r.sinceMajor, tags: ['nodejs', 'node-24', ...(fullRule?.module ? [fullRule.module] : [])] },
    });
  }

  for (const item of items) {
    if (seen.has(item.ruleId) || byId.has(item.ruleId)) continue;
    seen.add(item.ruleId);
    out.push({
      id: item.ruleId,
      name: item.ruleId,
      shortDescription: { text: redactSecrets(item.message.slice(0, 140)) },
      fullDescription: { text: redactSecrets(item.message) },
      defaultConfiguration: { level: 'warning' },
      properties: { severity: 'warning', tags: ['nodejs', 'node-24', 'unproven'] },
    });
  }

  return out;
}

/** Build an OASIS SARIF 2.1.0 object from a DetectReport without snippets, contents, fixes, or secret strings. */
export function buildSarif(report: DetectReport): Record<string, unknown> {
  const items = assignFingerprints(report.dir, report.findings, report.unproven, unprovenMessage);
  const srcRootUri = pathToFileURL(path.resolve(report.dir)).href.replace(/\/?$/, '/');

  const results = items.map((item) => ({
    ruleId: item.ruleId,
    level: severityToSarifLevel(item.severity, item.confidence),
    message: { text: redactSecrets(item.message) },
    locations: [
      {
        physicalLocation: {
          artifactLocation: {
            uri: item.file,
            uriBaseId: '%SRCROOT%',
          },
          region: {
            startLine: item.line,
            startColumn: 1,
          },
        },
      },
    ],
    partialFingerprints: {
      'nexus/finding/v1': item.fingerprint,
    },
    properties: {
      nexusSeverity: item.severity,
      confidence: item.confidence,
      ...(item.kind === 'unproven' ? { siteKind: 'unproven' } : {}),
    },
  }));

  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'NEXUS',
            semanticVersion: NEXUS_VERSION,
            informationUri: 'https://github.com/nexus-migration/nexus',
            rules: sarifRulesFor(items),
          },
        },
        originalUriBaseIds: {
          '%SRCROOT%': { uri: srcRootUri },
        },
        results,
        invocations: [
          {
            executionSuccessful: true,
            properties: {
              verdict: report.verdict,
              complete: report.complete,
              filesScanned: report.filesScanned,
              configFilesScanned: report.configFilesScanned,
              countsBySeverity: report.countsBySeverity,
              unprovenCount: report.unproven.length,
              skippedCount: report.skipped.length,
            },
          },
        ],
      },
    ],
  };
}

export function renderSarif(report: DetectReport): string {
  return redactSecrets(JSON.stringify(buildSarif(report), null, 2)) + '\n';
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Render a standard JUnit XML document for CI test-result panels. Zero source snippets or secrets. */
export function renderJunit(report: DetectReport): string {
  const items = assignFingerprints(report.dir, report.findings, report.unproven, unprovenMessage);
  const cases = items.length > 0
    ? items.map((item) => {
        const classname = xmlEscape(item.ruleId);
        const name = xmlEscape(`${item.file}:${item.line} (${item.fingerprint})`);
        const msg = xmlEscape(redactSecrets(item.message));
        const type = xmlEscape(`${item.severity}:${item.confidence}`);
        const detail = xmlEscape(`${item.file}:${item.line} ${item.ruleId} [${item.confidence}] fp=${item.fingerprint}`);
        return `    <testcase classname="${classname}" name="${name}">\n      <failure message="${msg}" type="${type}">${detail}</failure>\n    </testcase>`;
      }).join('\n')
    : `    <testcase classname="nexus.detect" name="${xmlEscape(`verdict:${report.verdict}`)}" />`;

  const totalTests = Math.max(1, items.length);
  const failures = items.length;
  return redactSecrets([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuites>',
    `  <testsuite name="nexus" tests="${totalTests}" failures="${failures}" errors="0" skipped="${report.skipped.length}">`,
    cases,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n'));
}
