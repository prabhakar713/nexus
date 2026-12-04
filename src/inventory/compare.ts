/**
 * WS8.1 Before vs After Inventory Behavior Baseline Comparator.
 *
 * Compares pre-migration and post-migration `InventoryDocument` snapshots to
 * detect missing or altered HTTP routes, message consumers, producers,
 * scheduled jobs, and entry points.
 */

import type { Category, RawItem } from './types.js';

export interface InventorySnapshotLike {
  items: RawItem[];
}

export interface InventoryBaselineDiff {
  schema: 1;
  regressionDetected: boolean;
  missingRoutes: string[];
  addedRoutes: string[];
  missingConsumers: string[];
  missingProducers: string[];
  missingScheduledJobs: string[];
  missingEntryPoints: string[];
}

function keyFor(item: RawItem): string {
  const a = item.attrs as Record<string, unknown>;
  switch (item.category) {
    case 'http-route':
      return `${String(a.method ?? 'ANY')} ${String(a.path ?? '<dynamic>')}`;
    case 'message-consumer':
    case 'message-producer':
      return `${String(a.destinationKind)}:${String(a.destination ?? '<dynamic>')}`;
    case 'scheduled-job':
      return `${String(a.name ?? a.schedule ?? item.file)}`;
    case 'entry-point':
      return `${String(a.entryKind)}:${String(a.target ?? item.file)}`;
    default:
      return `${item.category}:${item.file}:${item.line}`;
  }
}

function keysByCategory(doc: InventorySnapshotLike, cat: Category): Set<string> {
  return new Set(doc.items.filter((i) => i.category === cat).map(keyFor));
}

function diffSets(before: Set<string>, after: Set<string>): { missing: string[]; added: string[] } {
  const missing = [...before].filter((k) => !after.has(k)).sort();
  const added = [...after].filter((k) => !before.has(k)).sort();
  return { missing, added };
}

export function compareInventoryBaselines(
  baseline: InventorySnapshotLike,
  current: InventorySnapshotLike,
): InventoryBaselineDiff {
  const routes = diffSets(keysByCategory(baseline, 'http-route'), keysByCategory(current, 'http-route'));
  const consumers = diffSets(keysByCategory(baseline, 'message-consumer'), keysByCategory(current, 'message-consumer'));
  const producers = diffSets(keysByCategory(baseline, 'message-producer'), keysByCategory(current, 'message-producer'));
  const jobs = diffSets(keysByCategory(baseline, 'scheduled-job'), keysByCategory(current, 'scheduled-job'));
  const entries = diffSets(keysByCategory(baseline, 'entry-point'), keysByCategory(current, 'entry-point'));

  const regressionDetected =
    routes.missing.length > 0 ||
    consumers.missing.length > 0 ||
    producers.missing.length > 0 ||
    jobs.missing.length > 0 ||
    entries.missing.length > 0;

  return {
    schema: 1,
    regressionDetected,
    missingRoutes: routes.missing,
    addedRoutes: routes.added,
    missingConsumers: consumers.missing,
    missingProducers: producers.missing,
    missingScheduledJobs: jobs.missing,
    missingEntryPoints: entries.missing,
  };
}
