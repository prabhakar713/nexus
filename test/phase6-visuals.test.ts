import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildModuleSymbolGraph } from '../src/intelligence/module-graph.js';
import { buildDependencyGraph } from '../src/deps/graph.js';
import { buildHops } from '../src/upgrade/hops.js';
import { detectInDir } from '../src/detect/index.js';
import {
  moduleGraphToDiagram,
  dependencyGraphToDiagram,
  hopsToDiagram,
  findingsHeatmapToDiagram,
} from '../src/visuals/generators.js';
import { renderMermaid, renderDot, renderSvg } from '../src/visuals/render.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 6 Nexus Visuals (Option A: Mermaid / DOT / SVG)', () => {
  it('generates and renders module-graph with cycle highlighting in Mermaid, DOT, and SVG', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-vis-mod-'));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'vis-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'src', 'a.js'), "const b = require('./b');\nmodule.exports = { b };\n");
    writeFileSync(path.join(dir, 'src', 'b.js'), "const a = require('./a');\nmodule.exports = { a };\n");

    const graph = await buildModuleSymbolGraph(dir);
    const model = moduleGraphToDiagram(graph);
    expect(model.nodes).toHaveLength(2);
    expect(model.edges.some((e) => e.label === 'cycle' && e.severity === 'danger')).toBe(true);

    const mmd = renderMermaid(model);
    expect(mmd).toContain('flowchart LR');
    expect(mmd).toContain('-->|"cycle"|');
    expect(mmd).toContain('stroke:#ef4444');

    const dot = renderDot(model);
    expect(dot).toContain('digraph nexus {');
    expect(dot).toContain('color="#ef4444"');

    const svg = renderSvg(model);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('</svg>');
  });

  it('generates deps-graph, hops timeline, and findings heatmap diagrams', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-vis-all-'));
    temps.push(dir);
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'vis-deps', version: '1.0.0', dependencies: { express: '^4.18.0' } }),
    );
    writeFileSync(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'vis-deps',
        version: '1.0.0',
        lockfileVersion: 3,
        packages: {
          '': { dependencies: { express: '^4.18.0' } },
          'node_modules/express': { version: '4.18.2' },
        },
      }),
    );
    writeFileSync(path.join(dir, 'legacy.js'), 'const b = new Buffer("x");\n');

    const depModel = dependencyGraphToDiagram(buildDependencyGraph(dir));
    expect(depModel.nodes.some((n) => n.id === 'express')).toBe(true);
    expect(renderMermaid(depModel)).toContain('subgraph prod["Production"]');

    const hopModel = hopsToDiagram(buildHops(18, 'stepwise', {}, 26));
    expect(hopModel.nodes).toHaveLength(4);
    expect(renderMermaid(hopModel)).toContain('Node 24 -> 26');

    const findModel = findingsHeatmapToDiagram(await detectInDir(dir));
    expect(findModel.nodes.some((n) => n.id === 'legacy.js')).toBe(true);
    expect(renderSvg(findModel)).toContain('legacy.js');
  });
});
