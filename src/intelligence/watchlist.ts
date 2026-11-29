/**
 * Compatibility Watchlists & Deduplicated Alerting (Phase 18).
 *
 * Persists monitored application profiles and evaluates them against
 * CompatibilityKnowledgeGraph and ReleaseIntelligenceCollector, deduplicating
 * unchanged findings so operators are never spammed by repeated alerts.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';
import type { CompatibilityKnowledgeGraph } from './compat-graph.js';
import type { ReleaseIntelligenceCollector } from './release-collector.js';

export interface WatchlistEntry {
  appId: string;
  orgId: string;
  currentNodeMajor: number;
  targetNodeMajor: number;
  frameworks: string[];
  dependencies: string[];
  nativeAddons: string[];
  lastAlertDigest?: string;
  lastEvaluatedAt?: string;
}

export interface WatchlistEvaluation {
  appId: string;
  orgId: string;
  currentNodeMajor: number;
  targetNodeMajor: number;
  findings: Array<{ subject: string; kind: string; summary: string; confidence: string }>;
  alertTriggered: boolean;
  deduplicated: boolean;
  alertDigest: string;
}

export class CompatibilityWatchlistStore {
  private readonly entries = new Map<string, WatchlistEntry>();
  private readonly storePath?: string;

  constructor(storePath?: string) {
    this.storePath = storePath;
    if (this.storePath && existsSync(this.storePath)) {
      const raw = JSON.parse(readFileSync(this.storePath, 'utf8')) as WatchlistEntry[];
      for (const e of raw) this.entries.set(`${e.orgId}::${e.appId}`, e);
    }
  }

  private persist(): void {
    if (!this.storePath) return;
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeOutputAtomic(abs, Buffer.from(JSON.stringify([...this.entries.values()], null, 2) + '\n', 'utf8'));
  }

  upsert(entry: Omit<WatchlistEntry, 'lastAlertDigest' | 'lastEvaluatedAt'>): WatchlistEntry {
    const key = `${entry.orgId}::${entry.appId}`;
    const existing = this.entries.get(key);
    const saved: WatchlistEntry = {
      ...entry,
      lastAlertDigest: existing?.lastAlertDigest,
      lastEvaluatedAt: existing?.lastEvaluatedAt,
    };
    this.entries.set(key, saved);
    this.persist();
    return saved;
  }

  list(orgId?: string): WatchlistEntry[] {
    const all = [...this.entries.values()];
    return orgId ? all.filter((e) => e.orgId === orgId) : all;
  }

  evaluateAll(
    graph: CompatibilityKnowledgeGraph,
    collector: ReleaseIntelligenceCollector,
    orgId?: string,
  ): WatchlistEvaluation[] {
    const targets = this.list(orgId);
    const approved = collector.listApproved();
    const results: WatchlistEvaluation[] = [];

    for (const entry of targets) {
      const subjects = [...entry.frameworks, ...entry.dependencies, ...entry.nativeAddons];
      const findings: WatchlistEvaluation['findings'] = [];

      for (const subj of subjects) {
        for (const kind of ['framework', 'package', 'native-addon'] as const) {
          for (const rel of graph.queryByTarget(kind, subj)) {
            findings.push({
              subject: subj,
              kind: rel.relation,
              summary: rel.explanation,
              confidence: 'graph-verified',
            });
          }
        }
        for (const rec of approved) {
          if (rec.subject === subj && rec.affectedMajors.includes(entry.targetNodeMajor)) {
            findings.push({
              subject: rec.subject,
              kind: rec.changeKind,
              summary: rec.summary,
              confidence: rec.confidence,
            });
          }
        }
      }

      const alertDigest = createHash('sha256').update(JSON.stringify(findings)).digest('hex');
      const hasFindings = findings.length > 0;
      const deduplicated = hasFindings && entry.lastAlertDigest === alertDigest;
      const alertTriggered = hasFindings && !deduplicated;

      entry.lastAlertDigest = hasFindings ? alertDigest : undefined;
      entry.lastEvaluatedAt = new Date().toISOString();
      results.push({
        appId: entry.appId,
        orgId: entry.orgId,
        currentNodeMajor: entry.currentNodeMajor,
        targetNodeMajor: entry.targetNodeMajor,
        findings,
        alertTriggered,
        deduplicated,
        alertDigest,
      });
    }

    this.persist();
    return results;
  }
}
