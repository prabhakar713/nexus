/**
 * Control-Plane Web Dashboard HTML Renderer (Phase 14+ / Modernization).
 *
 * Renders a self-contained, zero-network, CSP-locked multi-tab operations
 * console for `nexus serve` (`GET /`). All dynamic API data is rendered via
 * XSS-safe DOM node creation (`textContent`), never `innerHTML`.
 */

import { NEXUS_VERSION } from '../core/version.js';

export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self';" />
  <title>NEXUS Control Plane Dashboard (v${NEXUS_VERSION})</title>
  <style>
    :root {
      --bg: #0b111b; --surface: #131b29; --surface-2: #1c2638; --text: #e6edf3; --muted: #8b9bb4;
      --border: #2a364d; --accent: #38bdf8; --accent-2: #238636; --danger: #f87171; --warn: #fbbf24; --ok: #4ade80; --info: #60a5fa;
      --code-bg: #070b12;
    }
    [data-theme="light"] {
      --bg: #f4f7fb; --surface: #ffffff; --surface-2: #edf2f7; --text: #0f172a; --muted: #475569;
      --border: #cbd5e1; --accent: #0284c7; --accent-2: #16a34a; --danger: #dc2626; --warn: #d97706; --ok: #16a34a; --info: #2563eb;
      --code-bg: #f8fafc;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.45; }
    .app { max-width: 1360px; margin: 0 auto; padding: 18px 22px 40px; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
    .brand { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 1.25rem; letter-spacing: -0.01em; }
    .pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; font-size: 0.75rem; font-weight: 600; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); }
    .pill.ok { border-color: var(--ok); color: var(--ok); }
    .pill.warn { border-color: var(--warn); color: var(--warn); }
    .pill.danger { border-color: var(--danger); color: var(--danger); }
    .header-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; margin-top: 14px; }
    .ctx-grid { display: grid; grid-template-columns: 2fr 1fr 1.4fr 84px 84px auto; gap: 8px; align-items: end; }
    @media (max-width: 960px) { .ctx-grid { grid-template-columns: 1fr 1fr; } }
    label.field { display: flex; flex-direction: column; gap: 4px; font-size: 0.74rem; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; }
    input, select, button, textarea { padding: 7px 10px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 0.86rem; font-family: inherit; }
    button { background: var(--surface-2); cursor: pointer; font-weight: 600; transition: border-color 0.15s; }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent-2); border-color: #2ea043; color: #fff; }
    button.secondary { background: transparent; }
    .tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 14px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
    .tab-btn { background: var(--surface); border: 1px solid var(--border); color: var(--muted); padding: 7px 13px; border-radius: 8px; }
    .tab-btn.active { background: var(--surface-2); color: var(--text); border-color: var(--accent); }
    .tab-pane { display: none; margin-top: 14px; }
    .tab-pane.active { display: block; }
    .toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 10px; margin-bottom: 14px; }
    .card { background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
    .card .k { font-size: 0.72rem; text-transform: uppercase; color: var(--muted); letter-spacing: 0.04em; }
    .card .v { font-size: 1.35rem; font-weight: 700; margin-top: 4px; word-break: break-word; }
    table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; font-size: 0.84rem; margin-top: 10px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { background: var(--surface-2); font-weight: 600; color: var(--muted); font-size: 0.76rem; text-transform: uppercase; }
    pre { background: var(--code-bg); border: 1px solid var(--border); padding: 12px; border-radius: 8px; overflow: auto; max-height: 460px; font-size: 0.8rem; margin: 0; white-space: pre-wrap; word-break: break-word; }
    .status-line { font-size: 0.82rem; color: var(--muted); margin-top: 6px; }
    .empty { padding: 18px; text-align: center; color: var(--muted); border: 1px dashed var(--border); border-radius: 8px; font-size: 0.88rem; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
    .chip { font-size: 0.78rem; padding: 4px 9px; border-radius: 999px; background: var(--surface-2); border: 1px solid var(--border); cursor: pointer; }
  </style>
</head>
<body>
<div class="app">
  <header>
    <div class="brand">
      <h1>NEXUS Control Plane Dashboard</h1>
      <span class="pill">v${NEXUS_VERSION}</span>
      <span id="healthPill" class="pill">Connecting...</span>
    </div>
    <div class="header-actions">
      <label class="pill" style="cursor:pointer;">
        Auto-refresh:
        <select id="refreshRate" style="border:none;background:transparent;padding:0 4px;font-size:0.75rem;">
          <option value="0">Off</option>
          <option value="5000">5s</option>
          <option value="15000">15s</option>
        </select>
      </label>
      <button id="themeBtn" type="button" class="secondary">Toggle Theme</button>
    </div>
  </header>

  <section class="panel">
    <div class="ctx-grid">
      <label class="field">Project Directory
        <input id="dir" type="text" placeholder="/path/to/nodejs-service" />
      </label>
      <label class="field">Org ID (x-nexus-org)
        <input id="orgId" type="text" placeholder="org-id" />
      </label>
      <label class="field">Bearer Token (optional)
        <input id="token" type="password" placeholder="HMAC Bearer token" />
      </label>
      <label class="field">From Node
        <input id="fromMajor" type="number" value="18" min="10" max="24" />
      </label>
      <label class="field">To Node
        <input id="toMajor" type="number" value="24" min="14" max="26" />
      </label>
      <button id="clearCtxBtn" type="button" class="secondary">Clear</button>
    </div>
    <div id="statusLine" class="status-line">Ready. Configure target directory or Org ID and choose an action.</div>
  </section>

  <nav class="tabs" role="tablist">
    <button type="button" class="tab-btn active" data-tab="overview">Overview</button>
    <button type="button" class="tab-btn" data-tab="analysis">Service Analysis</button>
    <button type="button" class="tab-btn" data-tab="copilot">AI Copilot</button>
    <button type="button" class="tab-btn" data-tab="portfolio">Portfolio &amp; Campaigns</button>
    <button type="button" class="tab-btn" data-tab="ops">Workers, Coverage &amp; Plugins</button>
    <button type="button" class="tab-btn" data-tab="visuals">Visuals</button>
    <button type="button" class="tab-btn" data-tab="raw">Raw JSON</button>
  </nav>

  <!-- TAB 1: OVERVIEW -->
  <section id="tab-overview" class="tab-pane active">
    <div class="panel">
      <div class="toolbar">
        <button type="button" class="primary" id="refreshOverviewBtn">Refresh Live Metrics</button>
        <button type="button" onclick="runAction('/api/detect', 'analysis')">Quick Detect</button>
        <button type="button" onclick="runGet('/api/workers', 'ops')">Inspect Workers</button>
        <button type="button" onclick="runGet('/api/portfolio/summary', 'portfolio')">Portfolio Summary</button>
      </div>
      <div id="overviewCards" class="cards"></div>
      <div id="overviewBody" class="empty">Click "Refresh Live Metrics" to inspect live server, queue, worker, and campaign telemetry.</div>
    </div>
  </section>

  <!-- TAB 2: SERVICE ANALYSIS -->
  <section id="tab-analysis" class="tab-pane">
    <div class="panel">
      <div class="toolbar">
        <button type="button" class="primary" onclick="runAction('/api/detect', 'analysis')">Detect</button>
        <button type="button" onclick="runAction('/api/preview', 'analysis')">Preview Diff</button>
        <button type="button" onclick="runAction('/api/audit-security', 'analysis')">Security Audit</button>
        <button type="button" onclick="runAction('/api/risk', 'analysis')">Risk Gate</button>
        <button type="button" onclick="runAction('/api/policy', 'analysis')">Policy Check</button>
        <input id="analysisFilter" type="search" placeholder="Filter findings..." style="margin-left:auto;min-width:210px;" />
      </div>
      <div id="analysisCards" class="cards"></div>
      <div id="analysisBody" class="empty">Run Detect, Preview, Security Audit, Risk Gate, or Policy Check on the configured Project Directory.</div>
    </div>
  </section>

  <!-- TAB 3: AI COPILOT -->
  <section id="tab-copilot" class="tab-pane">
    <div class="panel">
      <div class="chips">
        <span class="chip" data-q="Summarize top migration risks and blockers.">Summarize top risks</span>
        <span class="chip" data-q="Which breaking Node.js APIs require manual review?">Breaking APIs</span>
        <span class="chip" data-q="What security findings block production upgrade?">Security blockers</span>
      </div>
      <div class="toolbar">
        <input id="copilotQuestion" type="text" placeholder="Ask the evidence-grounded AI Migration Copilot..." style="flex:1;min-width:260px;" />
        <button type="button" class="primary" id="askCopilotBtn">Ask Copilot</button>
      </div>
      <div id="copilotBody" class="empty">Enter a question and click "Ask Copilot" (uses /api/copilot).</div>
    </div>
  </section>

  <!-- TAB 4: PORTFOLIO & CAMPAIGNS -->
  <section id="tab-portfolio" class="tab-pane">
    <div class="panel">
      <div class="toolbar">
        <button type="button" class="primary" onclick="runGet('/api/portfolio/summary', 'portfolio')">Portfolio Summary</button>
        <button type="button" onclick="runGet('/api/portfolio/priorities', 'portfolio')">Portfolio Priorities</button>
        <button type="button" onclick="runGet('/api/portfolio/progress', 'portfolio')">Portfolio Progress</button>
        <button type="button" onclick="runGet('/api/campaigns', 'portfolio')">Campaigns &amp; Fleet</button>
        <button type="button" id="exportCsvBtn">Download Portfolio CSV</button>
        <button type="button" id="exportJsonBtn">Download Portfolio JSON</button>
      </div>
      <div id="portfolioCards" class="cards"></div>
      <div id="portfolioBody" class="empty">Set Org ID (x-nexus-org) for tenant-isolated portfolio views, or load Campaigns &amp; Fleet.</div>
    </div>
  </section>

  <!-- TAB 5: WORKERS, COVERAGE & PLUGINS -->
  <section id="tab-ops" class="tab-pane">
    <div class="panel">
      <div class="toolbar">
        <button type="button" class="primary" onclick="runGet('/api/workers', 'ops')">Workers &amp; Queue</button>
        <button type="button" id="runCoverageBtn">Coverage Explorer</button>
        <button type="button" onclick="runGet('/api/plugins', 'ops')">Plugins</button>
        <button type="button" onclick="runGet('/api/intelligence/freshness', 'ops')">Knowledge Freshness</button>
        <button type="button" onclick="runGet('/api/intelligence/watchlist', 'ops')">Watchlists</button>
        <button type="button" onclick="runGet('/api/intelligence/failures', 'ops')">Failure Intel</button>
        <button type="button" onclick="runGet('/api/intelligence/recipe-health', 'ops')">Recipe Health</button>
        <input id="covFramework" type="text" placeholder="Framework (optional)" style="width:160px;" />
        <select id="covRisk">
          <option value="">Any risk</option>
          <option value="low">low</option>
          <option value="medium">medium</option>
          <option value="high">high</option>
        </select>
      </div>
      <div id="opsCards" class="cards"></div>
      <div id="opsBody" class="empty">Inspect Workers &amp; Queue, Migration Coverage, or Registered Plugins.</div>
    </div>
  </section>

  <!-- TAB 5.5: VISUALS -->
  <section id="tab-visuals" class="tab-pane">
    <div class="panel">
      <div class="toolbar">
        <select id="visualKind">
          <option value="module-graph">Module Graph</option>
          <option value="deps-graph">Dependency Graph</option>
          <option value="hops">Upgrade Hop Plan</option>
          <option value="findings">Findings Heatmap</option>
        </select>
        <select id="visualFormat">
          <option value="svg">SVG</option>
          <option value="mermaid">Mermaid</option>
          <option value="dot">Graphviz DOT</option>
        </select>
        <button type="button" class="primary" id="renderVisualBtn">Render Diagram</button>
        <button type="button" id="zoomInBtn">+</button>
        <button type="button" id="zoomOutBtn">-</button>
      </div>
      <div id="visualStage" class="empty" style="overflow:auto;min-height:240px;">Choose a diagram kind and click Render Diagram (/api/visualize).</div>
    </div>
  </section>

  <!-- TAB 6: RAW JSON -->
  <section id="tab-raw" class="tab-pane">
    <div class="panel">
      <div class="toolbar">
        <button type="button" id="copyJsonBtn">Copy JSON</button>
        <button type="button" id="downloadJsonBtn">Download JSON</button>
      </div>
      <pre id="out">No API response captured yet.</pre>
    </div>
  </section>
</div>

<script>
  const CTX_KEYS = ['dir', 'orgId', 'token', 'fromMajor', 'toMajor'];
  let lastRawJson = null;
  let lastAnalysis = { endpoint: '', data: null };
  let refreshTimer = null;

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'className') node.className = v;
        else node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function renderCards(container, items) {
    clearNode(container);
    for (const [label, val, cls] of items) {
      const card = el('div', { className: 'card' });
      card.appendChild(el('div', { className: 'k' }, label));
      const v = el('div', { className: 'v' }, val);
      if (cls) v.style.color = cls;
      card.appendChild(v);
      container.appendChild(card);
    }
  }

  function renderTable(headers, rows) {
    const tbl = el('table');
    const thead = el('thead');
    const htr = el('tr');
    for (const h of headers) htr.appendChild(el('th', null, h));
    thead.appendChild(htr);
    tbl.appendChild(thead);
    const tbody = el('tbody');
    for (const r of rows) {
      const tr = el('tr');
      for (const cell of r) tr.appendChild(el('td', null, cell === undefined || cell === null ? '-' : String(cell)));
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    return tbl;
  }

  function setStatus(msg) {
    document.getElementById('statusLine').textContent = msg;
  }

  function switchTab(name) {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + name));
  }

  function buildHeaders(isPost) {
    const h = {};
    if (isPost) h['Content-Type'] = 'application/json';
    const tok = document.getElementById('token').value.trim();
    const org = document.getElementById('orgId').value.trim();
    if (tok) h['Authorization'] = 'Bearer ' + tok;
    if (org) h['x-nexus-org'] = org;
    return h;
  }

  function saveContext() {
    try {
      for (const k of CTX_KEYS) sessionStorage.setItem('nexus_' + k, document.getElementById(k).value);
    } catch {}
  }

  function loadContext() {
    try {
      for (const k of CTX_KEYS) {
        const v = sessionStorage.getItem('nexus_' + k);
        if (v !== null) document.getElementById(k).value = v;
      }
      const theme = sessionStorage.getItem('nexus_theme');
      if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
    } catch {}
  }

  function showRaw(endpoint, data) {
    lastRawJson = data;
    document.getElementById('out').textContent = JSON.stringify(data, null, 2);
    setStatus('Completed ' + endpoint + ' at ' + new Date().toLocaleTimeString());
  }

  async function apiFetch(endpoint, method, body) {
    saveContext();
    setStatus((method === 'POST' ? 'Running ' : 'Fetching ') + endpoint + '...');
    const res = await fetch(endpoint, {
      method,
      headers: buildHeaders(method === 'POST'),
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!res.ok) throw new Error((json && json.error) ? json.error : ('HTTP ' + res.status));
    return json;
  }

  function renderAnalysisView(endpoint, data) {
    lastAnalysis = { endpoint, data };
    const cards = document.getElementById('analysisCards');
    const body = document.getElementById('analysisBody');
    clearNode(cards);
    clearNode(body);
    body.className = '';
    const q = document.getElementById('analysisFilter').value.trim().toLowerCase();

    if (endpoint === '/api/detect') {
      const cov = data.coverage || {};
      const sev = data.countsBySeverity || {};
      renderCards(cards, [
        ['Verdict', data.verdict || '-', data.verdict === 'pass' ? 'var(--ok)' : 'var(--warn)'],
        ['Must Fix', sev['must-fix'] ?? 0, 'var(--danger)'],
        ['Requires Testing', sev['requires-testing'] ?? 0, 'var(--warn)'],
        ['Coverage', cov.ratio !== undefined ? ((cov.ratio * 100).toFixed(1) + '%') : '-'],
        ['Files Scanned', data.filesScanned ?? 0],
      ]);
      const findings = (data.findings || []).filter((f) => !q || JSON.stringify(f).toLowerCase().includes(q));
      if (findings.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No matching findings.'));
      else body.appendChild(renderTable(['Severity', 'Confidence', 'Rule', 'Location', 'Message'], findings.map((f) => [f.severity, f.confidence, f.ruleId, f.file + ':' + f.line, f.message])));
      return;
    }

    if (endpoint === '/api/audit-security') {
      const domains = (data.bankingProfile && data.bankingProfile.domainsDetected) ? data.bankingProfile.domainsDetected.join(', ') : '-';
      renderCards(cards, [
        ['Critical', data.criticalCount ?? 0, 'var(--danger)'],
        ['High', data.highCount ?? 0, 'var(--warn)'],
        ['Medium', data.mediumCount ?? 0],
        ['Banking Domains', domains || 'none'],
      ]);
      const findings = (data.findings || []).filter((f) => !q || JSON.stringify(f).toLowerCase().includes(q));
      if (findings.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No security findings matched.'));
      else body.appendChild(renderTable(['Severity', 'Rule', 'Location', 'Message'], findings.map((f) => [f.severity, f.ruleId, (f.file || '-') + (f.line ? ':' + f.line : ''), f.message])));
      return;
    }

    if (endpoint === '/api/preview') {
      const files = Array.isArray(data.files) ? data.files : [];
      renderCards(cards, [
        ['Files Analyzed', data.totalFiles ?? files.length],
        ['Files Changed', data.filesWithChanges ?? files.filter((f) => f.changes > 0).length],
        ['Total Changes', data.totalChanges ?? 0],
      ]);
      if (files.length === 0) body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
      else body.appendChild(renderTable(['File', 'Changes', 'Recipes'], files.map((f) => [f.file, f.changes ?? 0, Array.isArray(f.recipes) ? f.recipes.join(', ') : '-'])));
      return;
    }

    if (endpoint === '/api/risk') {
      renderCards(cards, [
        ['Risk Score', data.riskScore ?? data.score ?? '-'],
        ['Risk Level', data.riskLevel ?? data.level ?? '-'],
        ['Recommendation', data.recommendation ?? '-'],
      ]);
      body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
      return;
    }

    if (endpoint === '/api/policy') {
      renderCards(cards, [
        ['Allowed', String(data.allowed ?? data.passed ?? '-'), data.allowed ? 'var(--ok)' : 'var(--danger)'],
        ['Violations', Array.isArray(data.violations) ? data.violations.length : (data.failedCount ?? 0)],
      ]);
      body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
      return;
    }

    body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
  }

  function renderPortfolioView(endpoint, data) {
    const cards = document.getElementById('portfolioCards');
    const body = document.getElementById('portfolioBody');
    clearNode(cards);
    clearNode(body);
    body.className = '';

    if (endpoint === '/api/portfolio/summary') {
      renderCards(cards, [
        ['Org ID', data.orgId || '-'],
        ['Total Repos', data.totalRepos ?? 0],
        ['Accessible', data.accessibleRepos ?? '-'],
      ]);
      body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
      return;
    }

    if (endpoint === '/api/portfolio/priorities') {
      const list = data.priorities || [];
      renderCards(cards, [['Org ID', data.orgId || '-'], ['Prioritized Apps', list.length]]);
      if (list.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No prioritized repositories found for this Org ID.'));
      else body.appendChild(renderTable(['ID', 'Name', 'Score', 'Risk', 'Wave'], list.map((p) => [p.repoId || p.id, p.name || '-', p.score ?? p.priorityScore ?? '-', p.riskLevel || '-', p.wave ?? '-'])));
      return;
    }

    if (endpoint === '/api/campaigns') {
      const m = data.metrics || {};
      const list = data.campaigns || [];
      renderCards(cards, [
        ['Total Campaigns', m.totalCampaigns ?? list.length],
        ['Active', m.activeCampaigns ?? 0],
        ['Completed', m.completedCampaigns ?? 0],
      ]);
      if (list.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No migration campaigns recorded.'));
      else {
        const tbl = renderTable(['ID', 'Name', 'Path', 'Status', 'Jobs', 'Actions'], list.map((c) => [c.id, c.name, 'Node ' + c.fromMajor + ' -> ' + c.toMajor, c.status, (c.jobs || []).length, '']));
        const rows = tbl.querySelectorAll('tbody tr');
        list.forEach((c, idx) => {
          const td = rows[idx]?.lastElementChild;
          if (!td) return;
          for (const op of ['pause', 'resume', 'cancel']) {
            const btn = el('button', { type: 'button', style: 'margin-right:4px;padding:3px 8px;font-size:0.75rem;' }, op);
            btn.addEventListener('click', async () => {
              try {
                await apiFetch('/api/campaigns/' + encodeURIComponent(c.id) + '/' + op, 'POST', {});
                runGet('/api/campaigns', 'portfolio');
              } catch (e) {
                setStatus('Campaign ' + op + ' error: ' + e.message);
              }
            });
            td.appendChild(btn);
          }
        });
        body.appendChild(tbl);
      }
      return;
    }

    body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
  }

  function renderOpsView(endpoint, data) {
    const cards = document.getElementById('opsCards');
    const body = document.getElementById('opsBody');
    clearNode(cards);
    clearNode(body);
    body.className = '';

    if (endpoint === '/api/workers') {
      const q = data.queue || {};
      const u = data.utilization || {};
      const workers = data.workers || [];
      renderCards(cards, [
        ['Queued Jobs', q.queued ?? 0],
        ['Leased Jobs', q.leased ?? 0],
        ['Completed Jobs', q.completed ?? 0, 'var(--ok)'],
        ['Failed / DLQ', (q.failed ?? 0) + ' / ' + (q.deadLetter ?? 0)],
        ['Healthy Workers', u.healthyWorkers ?? 0],
      ]);
      if (workers.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No workers currently registered.'));
      else body.appendChild(renderTable(['Worker ID', 'Status', 'Capabilities', 'Active / Max'], workers.map((w) => [w.workerId, w.status, (w.capabilities || []).join(', '), (Array.isArray(w.activeJobIds) ? w.activeJobIds.length : (w.activeJobs || 0)) + ' / ' + (w.maxConcurrency ?? w.maxConcurrent ?? 0)])));
      return;
    }

    if (endpoint.startsWith('/api/coverage')) {
      renderCards(cards, [
        ['Automated', data.automatedCount ?? data.automated?.length ?? '-'],
        ['Partial', data.partialCount ?? data.partial?.length ?? '-'],
        ['Manual', data.manualCount ?? data.manual?.length ?? '-'],
        ['Unsupported', data.unsupportedCount ?? data.unsupported?.length ?? '-'],
      ]);
      body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
      return;
    }

    if (endpoint === '/api/plugins') {
      const plugins = data.plugins || [];
      renderCards(cards, [['Registered Plugins', plugins.length]]);
      if (plugins.length === 0) body.appendChild(el('div', { className: 'empty' }, 'No plugins registered.'));
      else body.appendChild(renderTable(['ID', 'Name', 'Version', 'Category', 'Enabled'], plugins.map((p) => [p.id, p.name, p.version, p.category, p.enabled ? 'yes' : 'no'])));
      return;
    }

    body.appendChild(el('pre', null, JSON.stringify(data, null, 2)));
  }

  async function runAction(endpoint, tabName) {
    if (tabName) switchTab(tabName);
    const dir = document.getElementById('dir').value.trim();
    const fromMajor = Number(document.getElementById('fromMajor').value) || 18;
    const toMajor = Number(document.getElementById('toMajor').value) || 24;
    try {
      const json = await apiFetch(endpoint, 'POST', { dir, fromMajor, toMajor });
      showRaw(endpoint, json);
      renderAnalysisView(endpoint, json);
    } catch (e) {
      setStatus('Error on ' + endpoint + ': ' + e.message);
      document.getElementById('out').textContent = 'Error: ' + e.message;
    }
  }

  async function runGet(endpoint, tabName) {
    if (tabName) switchTab(tabName);
    try {
      const json = await apiFetch(endpoint, 'GET');
      showRaw(endpoint, json);
      if (tabName === 'portfolio') renderPortfolioView(endpoint, json);
      else if (tabName === 'ops') renderOpsView(endpoint, json);
    } catch (e) {
      setStatus('Error on ' + endpoint + ': ' + e.message);
      document.getElementById('out').textContent = 'Error: ' + e.message;
    }
  }

  async function refreshHealthAndOverview(withMetrics) {
    const pill = document.getElementById('healthPill');
    try {
      const h = await apiFetch('/health', 'GET');
      pill.textContent = (h.ok ? 'LIVE' : 'DRAINING') + ' · up ' + (h.uptimeSec ?? 0) + 's' + (h.authRequired ? ' · Auth' : '');
      pill.className = 'pill ' + (h.ok ? 'ok' : 'warn');
      if (withMetrics) {
        const m = await apiFetch('/api/metrics/summary', 'GET');
        showRaw('/api/metrics/summary', m);
        const cards = document.getElementById('overviewCards');
        renderCards(cards, [
          ['HTTP Requests', m.totalRequests ?? 0],
          ['Process RSS', Math.round((m.rssBytes ?? 0) / (1024 * 1024)) + ' MB'],
          ['Queued Jobs', m.queue?.queued ?? 0],
          ['Healthy Workers', m.workers?.healthyWorkers ?? 0],
          ['Campaigns', m.campaignsCount ?? 0],
        ]);
        const ob = document.getElementById('overviewBody');
        clearNode(ob);
        ob.className = '';
        ob.appendChild(el('pre', null, JSON.stringify(m, null, 2)));
      }
    } catch (e) {
      pill.textContent = 'OFFLINE / AUTH';
      pill.className = 'pill danger';
      setStatus('Status check: ' + e.message);
    }
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('themeBtn').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    if (next === 'light') document.documentElement.setAttribute('data-theme', 'light');
    else document.documentElement.removeAttribute('data-theme');
    try { sessionStorage.setItem('nexus_theme', next); } catch {}
  });

  document.getElementById('clearCtxBtn').addEventListener('click', () => {
    document.getElementById('dir').value = '';
    document.getElementById('orgId').value = '';
    document.getElementById('token').value = '';
    saveContext();
    setStatus('Cleared connection context.');
  });

  document.getElementById('analysisFilter').addEventListener('input', () => {
    if (lastAnalysis.data) renderAnalysisView(lastAnalysis.endpoint, lastAnalysis.data);
  });

  document.querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => { document.getElementById('copilotQuestion').value = c.dataset.q || ''; });
  });

  document.getElementById('askCopilotBtn').addEventListener('click', async () => {
    const dir = document.getElementById('dir').value.trim();
    const question = document.getElementById('copilotQuestion').value.trim();
    const fromMajor = Number(document.getElementById('fromMajor').value) || 18;
    const toMajor = Number(document.getElementById('toMajor').value) || 24;
    const body = document.getElementById('copilotBody');
    try {
      const json = await apiFetch('/api/copilot', 'POST', { dir, question, fromMajor, toMajor });
      showRaw('/api/copilot', json);
      clearNode(body);
      body.className = '';
      body.appendChild(el('pre', null, JSON.stringify(json, null, 2)));
    } catch (e) {
      setStatus('Copilot error: ' + e.message);
    }
  });

  document.getElementById('runCoverageBtn').addEventListener('click', () => {
    const from = Number(document.getElementById('fromMajor').value) || 18;
    const to = Number(document.getElementById('toMajor').value) || 24;
    const fw = document.getElementById('covFramework').value.trim();
    const risk = document.getElementById('covRisk').value;
    let url = '/api/coverage?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to);
    if (fw) url += '&framework=' + encodeURIComponent(fw);
    if (risk) url += '&risk=' + encodeURIComponent(risk);
    runGet(url, 'ops');
  });

  async function downloadPortfolio(format) {
    try {
      const res = await fetch('/api/portfolio/export?format=' + format, { headers: buildHeaders(false) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = el('a', { href: url, download: 'nexus-portfolio.' + format });
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus('Downloaded portfolio ' + format.toUpperCase());
    } catch (e) {
      setStatus('Export error: ' + e.message);
    }
  }

  let visualZoom = 1;
  async function renderVisualDiagram() {
    const stage = document.getElementById('visualStage');
    const kind = document.getElementById('visualKind').value;
    const format = document.getElementById('visualFormat').value;
    const dir = document.getElementById('dir').value.trim();
    const fromMajor = Number(document.getElementById('fromMajor').value || 18);
    const toMajor = Number(document.getElementById('toMajor').value || 24);
    try {
      const res = await fetch('/api/visualize', {
        method: 'POST',
        headers: buildHeaders(true),
        body: JSON.stringify({ dir, kind, format, fromMajor, toMajor }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      clearNode(stage);
      if (format === 'svg') {
        const parsed = new DOMParser().parseFromString(data.content, 'image/svg+xml');
        const svgEl = document.importNode(parsed.documentElement, true);
        svgEl.style.transformOrigin = 'top left';
        svgEl.style.transform = 'scale(' + visualZoom + ')';
        stage.appendChild(svgEl);
      } else {
        stage.appendChild(el('pre', null, data.content));
      }
      setStatus('Rendered ' + kind + ' (' + format + ')');
    } catch (e) {
      setStatus('Visual error: ' + e.message);
    }
  }
  document.getElementById('renderVisualBtn').addEventListener('click', renderVisualDiagram);
  document.getElementById('zoomInBtn').addEventListener('click', () => {
    visualZoom = Math.min(2.5, visualZoom + 0.2);
    const svg = document.querySelector('#visualStage svg');
    if (svg) svg.style.transform = 'scale(' + visualZoom + ')';
  });
  document.getElementById('zoomOutBtn').addEventListener('click', () => {
    visualZoom = Math.max(0.4, visualZoom - 0.2);
    const svg = document.querySelector('#visualStage svg');
    if (svg) svg.style.transform = 'scale(' + visualZoom + ')';
  });

  document.getElementById('exportCsvBtn').addEventListener('click', () => downloadPortfolio('csv'));
  document.getElementById('exportJsonBtn').addEventListener('click', () => downloadPortfolio('json'));
  document.getElementById('refreshOverviewBtn').addEventListener('click', () => refreshHealthAndOverview(true));

  document.getElementById('copyJsonBtn').addEventListener('click', async () => {
    if (!lastRawJson) return;
    try { await navigator.clipboard.writeText(JSON.stringify(lastRawJson, null, 2)); setStatus('Copied JSON to clipboard.'); } catch {}
  });

  document.getElementById('downloadJsonBtn').addEventListener('click', () => {
    if (!lastRawJson) return;
    const blob = new Blob([JSON.stringify(lastRawJson, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'nexus-response.json' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  document.getElementById('refreshRate').addEventListener('change', (e) => {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    const ms = Number(e.target.value);
    if (ms > 0) refreshTimer = setInterval(() => refreshHealthAndOverview(true), ms);
  });

  let sseSource = null;
  function connectSse() {
    if (sseSource) { try { sseSource.close(); } catch {} sseSource = null; }
    if (typeof EventSource === 'undefined') return;
    const tok = document.getElementById('token').value.trim();
    const url = tok ? '/api/events?token=' + encodeURIComponent(tok) : '/api/events';
    try {
      sseSource = new EventSource(url);
      sseSource.addEventListener('nexus', (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type && msg.type !== 'connected') {
            setStatus('Live event: ' + msg.type + ' at ' + new Date().toLocaleTimeString());
          }
        } catch {}
      });
    } catch {}
  }

  loadContext();
  refreshHealthAndOverview(false);
  connectSse();
</script>
</body>
</html>`;
}
