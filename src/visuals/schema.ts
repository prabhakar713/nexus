/**
 * Deterministic Diagram Model Schema (Phase 6 — Nexus Visuals, Option A).
 */

export type DiagramSeverity = 'normal' | 'warn' | 'danger' | 'ok';
export type DiagramFormat = 'mermaid' | 'dot' | 'svg' | 'json';
export type DiagramKind = 'module-graph' | 'deps-graph' | 'hops' | 'findings';

export interface DiagramNode {
  id: string;
  label: string;
  group?: string;
  severity?: DiagramSeverity;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
  severity?: DiagramSeverity;
}

export interface DiagramGroup {
  id: string;
  label: string;
}

export interface DiagramModel {
  schema: 1;
  kind: DiagramKind;
  title: string;
  direction: 'TD' | 'LR';
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  groups: DiagramGroup[];
}
