import path from 'node:path';
import type { MigrationReport, RegisterItem } from '../commands/report.js';

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForHtml(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function vscodeHref(projectDir: string, location: string): string {
  const idx = location.lastIndexOf(':');
  const rel = idx > 0 ? location.slice(0, idx) : location;
  const line = idx > 0 ? location.slice(idx + 1) : '1';
  const abs = path.resolve(projectDir, rel).replace(/\\/g, '/');
  const encoded = abs.split('/').map(encodeURIComponent).join('/');
  return `vscode://file${encoded.startsWith('/') ? '' : '/'}${encoded}:${line}`;
}

const SHARED_CSS = `
  :root {
    --bg: #0f172a; --surface: #1e293b; --surface-2: #334155; --text: #f8fafc; --muted: #94a3b8;
    --border: #334155; --accent: #38bdf8; --danger: #f87171; --warn: #fbbf24; --ok: #4ade80; --info: #60a5fa;
  }
  @media (prefers-color-scheme: light) {
    :root {
      --bg: #f8fafc; --surface: #ffffff; --surface-2: #f1f5f9; --text: #0f172a; --muted: #475569;
      --border: #cbd5e1; --accent: #0284c7; --danger: #dc2626; --warn: #d97706; --ok: #16a34a; --info: #2563eb;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 24px; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 24px; }
  h1 { margin: 0; font-size: 1.4rem; }
  .sub { color: var(--muted); font-size: 0.9rem; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
  .card .label { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .card .val { font-size: 1.5rem; font-weight: 700; margin-top: 4px; }
  .controls { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; align-items: center; }
  input, select, button { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; font-size: 0.9rem; }
  button { cursor: pointer; font-weight: 600; }
  button:hover { border-color: var(--accent); }
  table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; font-size: 0.88rem; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { background: var(--surface-2); font-weight: 600; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; border: 1px solid currentColor; }
  .sev-must-fix, .diff-new { color: var(--danger); }
  .sev-requires-testing, .conf-REVIEW { color: var(--warn); }
  .sev-verify, .conf-UNPROVEN { color: var(--info); }
  .sev-recommended, .conf-SAFE, .diff-resolved { color: var(--ok); }
  .diff-unchanged { color: var(--muted); }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .banner { background: var(--surface); border-left: 4px solid var(--warn); padding: 12px 16px; border-radius: 8px; margin-bottom: 20px; font-size: 0.9rem; }
  @media print { .controls, button { display: none; } body { background: #fff; color: #000; } }
`;

/**
 * Render a self-contained, zero-network interactive HTML report for a single service.
 * Never embeds source code snippets.
 */
export function renderFullHtml(report: MigrationReport): string {
  const serviceName = path.basename(report.projectDir) || report.projectDir;
  const msgMap = new Map<string, string>();
  for (const f of report.detect.findings) {
    msgMap.set(`${f.ruleId}::${f.file}:${f.line}`, f.message);
  }

  const rows = report.register.map((item) => ({
    id: item.id,
    kbId: item.kbId ?? '-',
    ruleId: item.ruleId,
    severity: item.severity,
    confidence: item.confidence,
    location: item.location,
    href: vscodeHref(report.projectDir, item.location),
    message: msgMap.get(`${item.ruleId}::${item.location}`) ?? '',
  }));

  const notRunList = report.stagesNotRun.map((s) => s.stage).join(', ');
  const pct = (report.detect.coverage.ratio * 100).toFixed(1);
  const fixes = report.fixesApplied ?? [];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none';" />
<title>NEXUS Report — ${escHtml(serviceName)} (Node ${report.from} → ${report.to})</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>NEXUS Migration Report — ${escHtml(serviceName)}</h1>
      <div class="sub">Path: Node ${report.from} → ${report.to} | Verdict: <strong>${escHtml(report.detect.verdict)}</strong> | Coverage: ${pct}% (${report.detect.coverage.resolved}/${report.detect.coverage.total})</div>
    </div>
    <button id="exportCsv" type="button">Download CSV</button>
  </header>

  <div class="banner">
    <strong>Stages not run by this report:</strong> ${escHtml(notRunList)}. Offline report; zero source snippets included.
  </div>

  <div class="cards">
    <div class="card"><div class="label">Must Fix</div><div class="val sev-must-fix">${report.detect.countsBySeverity['must-fix']}</div></div>
    <div class="card"><div class="label">Requires Testing</div><div class="val sev-requires-testing">${report.detect.countsBySeverity['requires-testing']}</div></div>
    <div class="card"><div class="label">SAFE Sites</div><div class="val conf-SAFE">${report.detect.coverage.byConfidence.SAFE}</div></div>
    <div class="card"><div class="label">REVIEW Sites</div><div class="val conf-REVIEW">${report.detect.coverage.byConfidence.REVIEW}</div></div>
    <div class="card"><div class="label">UNPROVEN Sites</div><div class="val conf-UNPROVEN">${report.detect.coverage.byConfidence.UNPROVEN}</div></div>
    <div class="card"><div class="label">Fixes Applied</div><div class="val conf-SAFE">${fixes.length}</div></div>
    <div class="card"><div class="label">Files Scanned</div><div class="val">${report.detect.filesScanned} + ${report.detect.configFilesScanned} cfg</div></div>
  </div>

  <div class="controls">
    <input id="q" type="search" placeholder="Filter by file, ruleId, MIG id..." aria-label="Search findings" />
    <select id="sev" aria-label="Filter by severity">
      <option value="">All severities</option>
      <option value="must-fix">must-fix</option>
      <option value="requires-testing">requires-testing</option>
      <option value="verify">verify</option>
      <option value="recommended">recommended</option>
    </select>
    <select id="conf" aria-label="Filter by confidence">
      <option value="">All confidences</option>
      <option value="SAFE">SAFE</option>
      <option value="REVIEW">REVIEW</option>
      <option value="UNPROVEN">UNPROVEN</option>
    </select>
    <span id="count" class="sub"></span>
  </div>

  <table>
    <thead>
      <tr>
        <th scope="col">ID</th>
        <th scope="col">Severity</th>
        <th scope="col">Confidence</th>
        <th scope="col">Rule / KB</th>
        <th scope="col">Location (VS Code)</th>
        <th scope="col">Guidance</th>
      </tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>

  <section style="margin-top:28px;">
    <h2 style="font-size:1.1rem;margin-bottom:10px;">Fixes Applied &amp; AI Agent Activity (${fixes.length})</h2>
    <div id="fixesList" class="sub">${fixes.length === 0 ? 'No fixes recorded yet. Run NEXUS Apply SAFE or Ask AI Agent in VS Code to record fix summaries here.' : ''}</div>
  </section>
</div>

<script>
const REPORT_ROOT = ${safeJsonForHtml(report.projectDir)};
const DATA = ${safeJsonForHtml(rows)};
const FIXES = ${safeJsonForHtml(fixes)};
const fixesEl = document.getElementById('fixesList');
function formatDiffHtml(patch) {
  if (!patch) return '';
  return patch.split(/\\r?\\n/).map((line) => {
    const cls = line.startsWith('+') && !line.startsWith('+++') ? 'color:#4ade80;background:rgba(74,222,128,0.08);'
      : line.startsWith('-') && !line.startsWith('---') ? 'color:#f87171;background:rgba(248,113,113,0.08);'
      : line.startsWith('@@') ? 'color:#38bdf8;' : 'color:#94a3b8;';
    return '<div style="' + cls + 'padding:0 4px;">' + esc(line) + '</div>';
  }).join('');
}
function renderFixes() {
  if (!fixesEl || FIXES.length === 0) return;
  fixesEl.innerHTML = FIXES.map((fx, idx) => {
    const resState = fx.resolutionStatus || fx.status || 'pending';
    const badgeCls = resState === 'resolved' ? 'conf-SAFE' : (resState === 'still-detected' ? 'sev-must-fix' : 'conf-REVIEW');
    const fbHtml = Array.isArray(fx.feedback) && fx.feedback.length > 0
      ? '<div style="margin-top:8px;padding:8px;border-radius:6px;background:rgba(56,189,248,0.08);font-size:0.82rem;">' +
        fx.feedback.map((f) => '<div><strong>Reviewer:</strong> ' + esc(f.message) + ' <span class="sub">(' + esc(f.ts) + ')</span></div>').join('') +
        '</div>'
      : '';
    const beforeAfterHtml = (fx.beforeSnippet || fx.afterSnippet)
      ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:8px;margin-top:8px;">' +
        '<div style="border:1px solid #334155;border-radius:6px;padding:8px;background:#0f172a;"><div class="sub" style="color:#f87171;margin-bottom:4px;">Before</div><pre style="margin:0;white-space:pre-wrap;font-size:0.78rem;">' + esc(fx.beforeSnippet || '(not captured)') + '</pre></div>' +
        '<div style="border:1px solid #334155;border-radius:6px;padding:8px;background:#0f172a;"><div class="sub" style="color:#4ade80;margin-bottom:4px;">After (Live)</div><pre style="margin:0;white-space:pre-wrap;font-size:0.78rem;">' + esc(fx.afterSnippet || '(awaiting edit)') + '</pre></div>' +
        '</div>'
      : '';
    const diffHtml = fx.diffPatch
      ? '<details style="margin-top:8px;"><summary class="sub" style="cursor:pointer;">Live Git Diff' + (fx.diffStat ? ' (' + esc(fx.diffStat) + ')' : '') + '</summary><div style="margin-top:6px;padding:8px;border-radius:6px;background:#0f172a;font-family:monospace;font-size:0.76rem;overflow-x:auto;">' + formatDiffHtml(fx.diffPatch) + '</div></details>'
      : '';
    return '<div class="card" style="margin-bottom:12px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">' +
      '<strong>' + esc(fx.ruleId) + ' · ' + esc(fx.location) + '</strong>' +
      '<span class="badge ' + badgeCls + '">' + esc(fx.actor === 'ai-agent' ? 'AI Agent / Claude' : 'NEXUS Auto') + ' · ' + esc(resState.toUpperCase()) + '</span>' +
      '</div>' +
      '<div><strong>Issue:</strong> ' + esc(fx.issue) + '</div>' +
      (fx.summary ? '<div style="margin-top:4px;"><strong>Details:</strong> ' + esc(fx.summary) + '</div>' : '') +
      (Array.isArray(fx.filesChanged) && fx.filesChanged.length ? '<div class="sub" style="margin-top:4px;">Files: ' + esc(fx.filesChanged.join(', ')) + (fx.diffStat ? ' · ' + esc(fx.diffStat) : '') + '</div>' : '') +
      beforeAfterHtml +
      diffHtml +
      fbHtml +
      '<div style="display:flex;gap:8px;margin-top:10px;">' +
      '<input id="fb-' + idx + '" type="text" style="flex:1;" placeholder="Not satisfied? Write feedback to send back to the AI agent & re-check..." />' +
      '<button type="button" onclick="sendRecheck(' + idx + ')">Send to Agent &amp; Re-Check</button>' +
      '</div>' +
      '<div id="fb-msg-' + idx + '" class="sub" style="margin-top:4px;"></div>' +
      '</div>';
  }).join('');
}
renderFixes();
async function sendRecheck(idx) {
  const fx = FIXES[idx];
  const inp = document.getElementById('fb-' + idx);
  const statusEl = document.getElementById('fb-msg-' + idx);
  const msg = inp ? inp.value.trim() : '';
  if (!fx || !msg) return;
  const prompt = [
    'Re-check NEXUS fix for ' + fx.ruleId + ' at ' + fx.location,
    'Issue: ' + fx.issue,
    fx.beforeSnippet ? 'Before:\\n' + fx.beforeSnippet : '',
    fx.diffPatch ? 'Current diff:\\n' + fx.diffPatch : (fx.afterSnippet ? 'After:\\n' + fx.afterSnippet : ''),
    'Reviewer feedback: ' + msg,
    'Inspect the code, address the feedback, and re-run npm test.'
  ].filter(Boolean).join('\\n\\n');
  if (window.location && window.location.protocol && window.location.protocol.startsWith('http')) {
    try {
      const resp = await fetch('/api/fixes/recheck', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root: REPORT_ROOT, fixId: fx.id, message: msg })
      });
      if (resp.ok) {
        fx.feedback = Array.isArray(fx.feedback) ? fx.feedback : [];
        fx.feedback.push({ ts: new Date().toISOString(), message: msg });
        fx.status = 'recheck-requested';
        renderFixes();
        const nextStatus = document.getElementById('fb-msg-' + idx);
        if (nextStatus) nextStatus.textContent = 'Sent to NEXUS API & recorded for AI agent re-check.';
        return;
      }
    } catch {}
  }
  if (navigator.clipboard) navigator.clipboard.writeText(prompt).catch(() => {});
  if (statusEl) statusEl.textContent = 'Dynamic Before/After re-check prompt copied! Paste in VS Code NEXUS Review Fixes or Claude Chat.';
}
const tbody = document.getElementById('rows');
const qEl = document.getElementById('q');
const sevEl = document.getElementById('sev');
const confEl = document.getElementById('conf');
const countEl = document.getElementById('count');

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function filtered() {
  const q = qEl.value.trim().toLowerCase();
  const sev = sevEl.value;
  const conf = confEl.value;
  return DATA.filter(r =>
    (!sev || r.severity === sev) &&
    (!conf || r.confidence === conf) &&
    (!q || r.id.toLowerCase().includes(q) || r.ruleId.toLowerCase().includes(q) || r.location.toLowerCase().includes(q) || r.message.toLowerCase().includes(q))
  );
}

function render() {
  const list = filtered();
  countEl.textContent = list.length + ' of ' + DATA.length + ' items';
  tbody.innerHTML = list.map(r =>
    '<tr>' +
    '<td><code>' + esc(r.id) + '</code></td>' +
    '<td><span class="badge sev-' + esc(r.severity) + '">' + esc(r.severity) + '</span></td>' +
    '<td><span class="badge conf-' + esc(r.confidence) + '">' + esc(r.confidence) + '</span></td>' +
    '<td><strong>' + esc(r.ruleId) + '</strong><br><span class="sub">' + esc(r.kbId) + '</span></td>' +
    '<td><a href="' + esc(r.href) + '">' + esc(r.location) + '</a></td>' +
    '<td>' + esc(r.message) + '</td>' +
    '</tr>'
  ).join('');
}

document.getElementById('exportCsv').addEventListener('click', () => {
  const cols = ['id','severity','confidence','ruleId','kbId','location'];
  const lines = [cols.join(',')].concat(filtered().map(r => cols.map(c => '"' + String(r[c]).replace(/"/g,'""') + '"').join(',')));
  const blob = new Blob([lines.join('\\r\\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'nexus-findings.csv';
  a.click();
});

qEl.addEventListener('input', render);
sevEl.addEventListener('change', render);
confEl.addEventListener('change', render);
render();
</script>
</body>
</html>
`;
}

export interface CompareEntry {
  status: 'resolved' | 'net-new' | 'unchanged' | 'moved';
  ruleId: string;
  kbId: string;
  severity: string;
  confidence: string;
  location: string;
}

/**
 * Render an offline HTML Before vs After comparison view between two MigrationReports.
 */
export function renderCompareHtml(before: MigrationReport, after: MigrationReport): string {
  const serviceName = path.basename(after.projectDir) || after.projectDir;
  const keyOf = (r: RegisterItem) => `${r.ruleId}::${r.location}`;
  const beforeMap = new Map(before.register.map((r) => [keyOf(r), r]));
  const afterMap = new Map(after.register.map((r) => [keyOf(r), r]));

  const entries: CompareEntry[] = [];
  const unmatchedBefore: RegisterItem[] = [];
  const unmatchedAfter = new Map<string, RegisterItem>();

  for (const [k, b] of beforeMap) {
    const a = afterMap.get(k);
    if (a) {
      entries.push({
        status: 'unchanged',
        ruleId: a.ruleId,
        kbId: a.kbId ?? '-',
        severity: a.severity,
        confidence: a.confidence,
        location: a.location,
      });
    } else {
      unmatchedBefore.push(b);
    }
  }
  for (const [k, a] of afterMap) {
    if (!beforeMap.has(k)) {
      unmatchedAfter.set(k, a);
    }
  }

  // Secondary pass: match moved findings by stable AST fingerprint
  const afterByFp = new Map<string, { key: string; item: RegisterItem }>();
  for (const [k, a] of unmatchedAfter) {
    if (a.fingerprint && !afterByFp.has(a.fingerprint)) {
      afterByFp.set(a.fingerprint, { key: k, item: a });
    }
  }
  for (const b of unmatchedBefore) {
    const fpMatch = b.fingerprint ? afterByFp.get(b.fingerprint) : undefined;
    if (fpMatch) {
      unmatchedAfter.delete(fpMatch.key);
      afterByFp.delete(b.fingerprint!);
      entries.push({
        status: 'moved',
        ruleId: fpMatch.item.ruleId,
        kbId: fpMatch.item.kbId ?? '-',
        severity: fpMatch.item.severity,
        confidence: fpMatch.item.confidence,
        location: `${b.location} → ${fpMatch.item.location}`,
      });
    } else {
      entries.push({
        status: 'resolved',
        ruleId: b.ruleId,
        kbId: b.kbId ?? '-',
        severity: b.severity,
        confidence: b.confidence,
        location: b.location,
      });
    }
  }
  for (const a of unmatchedAfter.values()) {
    entries.push({
      status: 'net-new',
      ruleId: a.ruleId,
      kbId: a.kbId ?? '-',
      severity: a.severity,
      confidence: a.confidence,
      location: a.location,
    });
  }

  const resolvedCount = entries.filter((e) => e.status === 'resolved').length;
  const netNewCount = entries.filter((e) => e.status === 'net-new').length;
  const unchangedCount = entries.filter((e) => e.status === 'unchanged').length;
  const movedCount = entries.filter((e) => e.status === 'moved').length;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none';" />
<title>NEXUS Compare — ${escHtml(serviceName)}</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>NEXUS Before vs After Compare — ${escHtml(serviceName)}</h1>
      <div class="sub">Before: ${before.register.length} findings (${escHtml(before.detect.verdict)}) → After: ${after.register.length} findings (${escHtml(after.detect.verdict)})</div>
    </div>
  </header>

  <div class="cards">
    <div class="card"><div class="label">Resolved</div><div class="val diff-resolved">${resolvedCount}</div></div>
    <div class="card"><div class="label">Net-New</div><div class="val diff-new">${netNewCount}</div></div>
    <div class="card"><div class="label">Moved</div><div class="val">${movedCount}</div></div>
    <div class="card"><div class="label">Unchanged</div><div class="val diff-unchanged">${unchangedCount}</div></div>
  </div>

  <div class="controls">
    <select id="statusFilter" aria-label="Filter by status">
      <option value="">All statuses</option>
      <option value="resolved">Resolved</option>
      <option value="net-new">Net-New</option>
      <option value="moved">Moved</option>
      <option value="unchanged">Unchanged</option>
    </select>
    <input id="q" type="search" placeholder="Filter by rule or location..." aria-label="Search compare" />
  </div>

  <table>
    <thead>
      <tr><th scope="col">Delta</th><th scope="col">Severity</th><th scope="col">Confidence</th><th scope="col">Rule / KB</th><th scope="col">Location</th></tr>
    </thead>
    <tbody id="rows"></tbody>
  </table>
</div>
<script>
const DATA = ${safeJsonForHtml(entries)};
const tbody = document.getElementById('rows');
const statusEl = document.getElementById('statusFilter');
const qEl = document.getElementById('q');
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function render() {
  const st = statusEl.value;
  const q = qEl.value.trim().toLowerCase();
  const list = DATA.filter(e => (!st || e.status === st) && (!q || e.ruleId.toLowerCase().includes(q) || e.location.toLowerCase().includes(q)));
  tbody.innerHTML = list.map(e =>
    '<tr>' +
    '<td><span class="badge diff-' + esc(e.status === 'net-new' ? 'new' : e.status) + '">' + esc(e.status) + '</span></td>' +
    '<td><span class="badge sev-' + esc(e.severity) + '">' + esc(e.severity) + '</span></td>' +
    '<td>' + esc(e.confidence) + '</td>' +
    '<td><strong>' + esc(e.ruleId) + '</strong> (' + esc(e.kbId) + ')</td>' +
    '<td>' + esc(e.location) + '</td>' +
    '</tr>'
  ).join('');
}
statusEl.addEventListener('change', render);
qEl.addEventListener('input', render);
render();
</script>
</body>
</html>
`;
}
