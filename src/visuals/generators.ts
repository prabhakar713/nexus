/**
 * Source-Derived Diagram Generators (Phase 6 — Nexus Visuals, Option A).
 */
import type { DetectReport } from '../detect/index.js';
import type { DependencyGraphReport } from '../deps/graph.js';
import type { ModuleSymbolGraph } from '../intelligence/module-graph.js';
import type { Hop } from '../upgrade/hops.js';
import type { DiagramEdge, DiagramModel, DiagramNode, DiagramSeverity } from './schema.js';

export function moduleGraphToDiagram(graph: ModuleSymbolGraph): DiagramModel {
  const cycleFiles = new Set<string>();
  const cycleEdges = new Set<string>();
  for (const cycle of graph.internalCycles) {
    for (let i = 0; i < cycle.length; i++) {
      cycleFiles.add(cycle[i]!);
      const next = cycle[(i + 1) % cycle.length]!;
      cycleEdges.add(`${cycle[i]}->${next}`);
    }
  }

  const nodes: DiagramNode[] = Object.keys(graph.nodes)
    .sort()
    .map((file) => {
      const m = graph.nodes[file]!;
      return {
        id: file,
        label: m.dynamicLoads.length > 0 ? `${file} (dynamic:${m.dynamicLoads.length})` : file,
        severity: cycleFiles.has(file) ? 'danger' : m.dynamicLoads.length > 0 ? 'warn' : 'normal',
      };
    });

  const edges: DiagramEdge[] = [];
  for (const file of Object.keys(graph.nodes).sort()) {
    for (const target of graph.nodes[file]!.internalImports) {
      const isCycle = cycleEdges.has(`${file}->${target}`);
      edges.push({
        from: file,
        to: target,
        ...(isCycle ? { label: 'cycle', severity: 'danger' as const } : {}),
      });
    }
  }

  return {
    schema: 1,
    kind: 'module-graph',
    title: `NEXUS Module Graph (${nodes.length} files, ${graph.internalCycles.length} cycle(s))`,
    direction: 'LR',
    nodes,
    edges,
    groups: [],
  };
}

export function dependencyGraphToDiagram(report: DependencyGraphReport): DiagramModel {
  const dupSet = new Set(report.duplicates.map((d) => d.name));
  const peerSet = new Set(report.peerConflicts.map((p) => p.peer));
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];

  for (const name of Object.keys(report.nodes).sort()) {
    const dep = report.nodes[name]!;
    const ver = dep.installedVersions[0] ?? dep.declaredRange ?? '?';
    const severity: DiagramSeverity = peerSet.has(name) ? 'danger' : dupSet.has(name) ? 'warn' : 'normal';
    nodes.push({ id: name, label: `${name}@${ver}`, group: dep.dependencyType, severity });
    for (const child of Object.keys(dep.dependencies).sort()) {
      if (report.nodes[child]) {
        edges.push({ from: name, to: child });
      }
    }
  }

  return {
    schema: 1,
    kind: 'deps-graph',
    title: `NEXUS Dependency Graph (${nodes.length} packages, ${report.duplicates.length} duplicate(s), ${report.peerConflicts.length} peer conflict(s))`,
    direction: 'TD',
    nodes,
    edges,
    groups: [
      { id: 'prod', label: 'Production' },
      { id: 'dev', label: 'Development' },
      { id: 'transitive', label: 'Transitive' },
    ],
  };
}

export function hopsToDiagram(hops: Hop[]): DiagramModel {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];

  for (const h of hops) {
    const id = `hop_${h.from}_${h.to}`;
    const hasManual = h.manualRecipes.length > 0;
    nodes.push({
      id,
      label: `Node ${h.from} -> ${h.to} (rules:${h.detectRules.length}, safe:${h.recipes.length}, manual:${h.manualRecipes.length})`,
      severity: hasManual ? 'warn' : 'ok',
    });
  }
  for (let i = 0; i < hops.length - 1; i++) {
    edges.push({
      from: `hop_${hops[i]!.from}_${hops[i]!.to}`,
      to: `hop_${hops[i + 1]!.from}_${hops[i + 1]!.to}`,
      label: `hop ${i + 1}`,
    });
  }

  return {
    schema: 1,
    kind: 'hops',
    title: `NEXUS Upgrade Hop Plan (${hops.length} hop(s))`,
    direction: 'LR',
    nodes,
    edges,
    groups: [],
  };
}

export function findingsHeatmapToDiagram(detect: DetectReport): DiagramModel {
  const byFile = new Map<string, { safe: number; review: number; unproven: number; mustFix: number }>();
  for (const f of detect.findings) {
    const cur = byFile.get(f.file) ?? { safe: 0, review: 0, unproven: 0, mustFix: 0 };
    if (f.confidence === 'SAFE') cur.safe++;
    else if (f.confidence === 'REVIEW') cur.review++;
    else cur.unproven++;
    if (f.severity === 'must-fix') cur.mustFix++;
    byFile.set(f.file, cur);
  }

  const nodes: DiagramNode[] = [...byFile.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([file, c]) => {
      const severity: DiagramSeverity = c.mustFix > 0 ? 'danger' : c.review + c.unproven > 0 ? 'warn' : 'ok';
      return {
        id: file,
        label: `${file} (SAFE:${c.safe} REV:${c.review} UNP:${c.unproven})`,
        severity,
      };
    });

  return {
    schema: 1,
    kind: 'findings',
    title: `NEXUS Findings Heatmap (${detect.findings.length} finding(s) across ${nodes.length} file(s))`,
    direction: 'TD',
    nodes,
    edges: [],
    groups: [],
  };
}
