/**
 * Deterministic Offline Renderers for DiagramModel (Mermaid, Graphviz DOT, Standalone SVG).
 */
import type { DiagramModel, DiagramSeverity } from './schema.js';

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, '_');
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function escMermaid(text: string): string {
  return text.replace(/"/g, "'").replace(/[\r\n]+/g, ' ');
}

function escDot(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ');
}

function escXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function severityColor(sev?: DiagramSeverity): string {
  if (sev === 'danger') return '#ef4444';
  if (sev === 'warn') return '#f59e0b';
  if (sev === 'ok') return '#10b981';
  return '#38bdf8';
}

export function renderMermaid(model: DiagramModel): string {
  const lines: string[] = [`flowchart ${model.direction}`];
  const grouped = new Map<string, typeof model.nodes>();
  const ungrouped: typeof model.nodes = [];

  for (const n of model.nodes) {
    if (n.group) {
      const list = grouped.get(n.group) ?? [];
      list.push(n);
      grouped.set(n.group, list);
    } else {
      ungrouped.push(n);
    }
  }

  for (const g of model.groups) {
    const members = grouped.get(g.id) ?? [];
    if (members.length === 0) continue;
    lines.push(`  subgraph ${safeId(g.id)}["${escMermaid(g.label)}"]`);
    for (const n of members) {
      lines.push(`    ${safeId(n.id)}["${escMermaid(n.label)}"]`);
    }
    lines.push('  end');
  }

  for (const n of ungrouped) {
    lines.push(`  ${safeId(n.id)}["${escMermaid(n.label)}"]`);
  }

  for (const e of model.edges) {
    const arrow = e.label ? `-->|"${escMermaid(e.label)}"|` : '-->';
    lines.push(`  ${safeId(e.from)} ${arrow} ${safeId(e.to)}`);
  }

  for (const n of model.nodes) {
    if (n.severity === 'danger') lines.push(`  style ${safeId(n.id)} stroke:#ef4444,stroke-width:2px`);
    else if (n.severity === 'warn') lines.push(`  style ${safeId(n.id)} stroke:#f59e0b,stroke-width:2px`);
    else if (n.severity === 'ok') lines.push(`  style ${safeId(n.id)} stroke:#10b981,stroke-width:2px`);
  }

  return lines.join('\n') + '\n';
}

export function renderDot(model: DiagramModel): string {
  const lines: string[] = [
    'digraph nexus {',
    `  rankdir=${model.direction === 'LR' ? 'LR' : 'TB'};`,
    `  label="${escDot(model.title)}";`,
    '  node [shape=box, style=rounded, fontname="sans-serif"];',
  ];

  for (const n of model.nodes) {
    lines.push(`  "${escDot(n.id)}" [label="${escDot(n.label)}", color="${severityColor(n.severity)}"];`);
  }
  for (const e of model.edges) {
    const attrs: string[] = [];
    if (e.label) attrs.push(`label="${escDot(e.label)}"`);
    if (e.severity === 'danger' || e.severity === 'warn') attrs.push(`color="${severityColor(e.severity)}"`);
    const attrStr = attrs.length ? ` [${attrs.join(', ')}]` : '';
    lines.push(`  "${escDot(e.from)}" -> "${escDot(e.to)}"${attrStr};`);
  }

  lines.push('}');
  return lines.join('\n') + '\n';
}

export function renderSvg(model: DiagramModel): string {
  const cols = model.direction === 'LR' ? Math.max(1, model.nodes.length) : 3;
  const boxW = 210;
  const boxH = 52;
  const gapX = 48;
  const gapY = 48;
  const padX = 32;
  const padY = 56;

  const pos = new Map<string, { x: number; y: number }>();
  model.nodes.forEach((n, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    pos.set(n.id, { x: padX + col * (boxW + gapX), y: padY + row * (boxH + gapY) });
  });

  const rows = Math.max(1, Math.ceil(model.nodes.length / cols));
  const width = Math.max(420, padX * 2 + Math.min(cols, Math.max(1, model.nodes.length)) * (boxW + gapX) - gapX);
  const height = Math.max(180, padY + rows * (boxH + gapY) + 24);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<defs><marker id="nx-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/></marker></defs>',
    `<rect width="100%" height="100%" fill="#0f172a"/>`,
    `<text x="${padX}" y="30" fill="#f8fafc" font-family="sans-serif" font-size="16" font-weight="bold">${escXml(model.title)}</text>`,
  ];

  for (const e of model.edges) {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    if (!a || !b) continue;
    const x1 = a.x + boxW / 2;
    const y1 = a.y + boxH / 2;
    const x2 = b.x + boxW / 2;
    const y2 = b.y + boxH / 2;
    const stroke = e.severity === 'danger' || e.severity === 'warn' ? severityColor(e.severity) : '#64748b';
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="1.5" marker-end="url(#nx-arrow)"/>`);
  }

  for (const n of model.nodes) {
    const p = pos.get(n.id)!;
    const stroke = severityColor(n.severity);
    parts.push(`<rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="8" fill="#1e293b" stroke="${stroke}" stroke-width="2"/>`);
    const label = n.label.length > 28 ? n.label.slice(0, 27) + '...' : n.label;
    parts.push(`<text x="${p.x + boxW / 2}" y="${p.y + boxH / 2 + 5}" text-anchor="middle" fill="#e2e8f0" font-family="monospace" font-size="12">${escXml(label)}</text>`);
  }

  parts.push('</svg>');
  return parts.join('\n') + '\n';
}
