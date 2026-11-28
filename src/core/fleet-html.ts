export interface FleetHtmlService {
  name: string;
  from: number;
  state: string;
  nextGate?: string | null;
  approvals?: unknown[];
  blocker?: string | null;
}

export interface FleetHtmlStatus {
  head?: string | null;
  activeService?: string | null;
  services: FleetHtmlService[];
}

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

/**
 * Interactive Fleet Status Dashboard (`fleet.html`). Offline, zero-network (`connect-src 'none'`), zero source text.
 */
export function renderFleetHtml(status: FleetHtmlStatus): string {
  const counts = {
    total: status.services.length,
    done: status.services.filter((s) => s.state === 'done').length,
    inProgress: status.services.filter((s) => s.state !== 'pending' && s.state !== 'done' && s.state !== 'blocked').length,
    blocked: status.services.filter((s) => s.state === 'blocked').length,
    pending: status.services.filter((s) => s.state === 'pending').length,
  };

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none';" />
<title>NEXUS Fleet Dashboard</title>
<style>
  :root { --bg: #0f172a; --surface: #1e293b; --text: #f8fafc; --muted: #94a3b8; --border: #334155; --ok: #4ade80; --warn: #fbbf24; --danger: #f87171; --accent: #38bdf8; }
  @media (prefers-color-scheme: light) { :root { --bg: #f8fafc; --surface: #ffffff; --text: #0f172a; --muted: #475569; --border: #cbd5e1; --ok: #16a34a; --warn: #d97706; --danger: #dc2626; --accent: #0284c7; } }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--text); }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 24px; }
  h1 { margin: 0 0 6px; font-size: 1.45rem; }
  .sub { color: var(--muted); font-size: 0.9rem; margin-bottom: 20px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
  .card .label { font-size: 0.78rem; text-transform: uppercase; color: var(--muted); }
  .card .val { font-size: 1.5rem; font-weight: 700; margin-top: 4px; }
  .controls { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; }
  input, select, button { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; font-size: 0.9rem; }
  table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; font-size: 0.88rem; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; border: 1px solid currentColor; }
  .st-done { color: var(--ok); } .st-blocked { color: var(--danger); } .st-pending { color: var(--muted); } .st-active { color: var(--accent); }
</style>
</head>
<body>
<div class="wrap">
  <h1>NEXUS Fleet Status Board</h1>
  <div class="sub">Ledger head: <code>${escHtml(status.head ?? 'none')}</code> | Active service: <strong>${escHtml(status.activeService ?? 'none')}</strong></div>
  <div class="cards">
    <div class="card"><div class="label">Total Services</div><div class="val">${counts.total}</div></div>
    <div class="card"><div class="label">Done</div><div class="val st-done">${counts.done}</div></div>
    <div class="card"><div class="label">In Progress</div><div class="val st-active">${counts.inProgress}</div></div>
    <div class="card"><div class="label">Blocked</div><div class="val st-blocked">${counts.blocked}</div></div>
    <div class="card"><div class="label">Pending</div><div class="val st-pending">${counts.pending}</div></div>
  </div>
  <div class="controls">
    <input id="q" type="search" placeholder="Filter service name..." aria-label="Search services" />
    <select id="st" aria-label="Filter by state">
      <option value="">All states</option>
      <option value="done">done</option>
      <option value="blocked">blocked</option>
      <option value="pending">pending</option>
    </select>
  </div>
  <table>
    <thead><tr><th scope="col">Service</th><th scope="col">From</th><th scope="col">State</th><th scope="col">Next Gate</th><th scope="col">Approvals</th></tr></thead>
    <tbody id="rows"></tbody>
  </table>
</div>
<script>
const SERVICES = ${safeJsonForHtml(status.services)};
const tbody = document.getElementById('rows');
const qEl = document.getElementById('q');
const stEl = document.getElementById('st');
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function render() {
  const q = qEl.value.trim().toLowerCase();
  const st = stEl.value;
  const list = SERVICES.filter(s => (!q || s.name.toLowerCase().includes(q)) && (!st || s.state === st));
  tbody.innerHTML = list.map(s => {
    const cls = s.state === 'done' ? 'st-done' : s.state === 'blocked' ? 'st-blocked' : s.state === 'pending' ? 'st-pending' : 'st-active';
    const approvals = (s.approvals || []).length;
    return '<tr><td><strong>' + esc(s.name) + '</strong></td><td>Node ' + esc(s.from) + '</td><td><span class="badge ' + cls + '">' + esc(s.state) + '</span></td><td>' + esc(s.nextGate ?? '-') + '</td><td>' + approvals + '</td></tr>';
  }).join('');
}
qEl.addEventListener('input', render);
stEl.addEventListener('change', render);
render();
</script>
</body>
</html>
`;
}

/**
 * Executive One-Pager (`executive.html`): no JavaScript, no links, A4 print-ready summary.
 */
export function renderExecutiveHtml(status: FleetHtmlStatus): string {
  const total = status.services.length;
  const done = status.services.filter((s) => s.state === 'done').length;
  const blocked = status.services.filter((s) => s.state === 'blocked');
  const pct = total > 0 ? ((done / total) * 100).toFixed(0) : '0';

  const blockedRows = blocked.length === 0
    ? '<tr><td colspan="3">None</td></tr>'
    : blocked.map((b) => `<tr><td>${escHtml(b.name)}</td><td>Node ${b.from} → 24</td><td>${escHtml(b.blocker ?? 'Awaiting human review')}</td></tr>`).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; connect-src 'none';" />
<title>NEXUS Executive Summary</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: ui-sans-serif, system-ui, sans-serif; color: #0f172a; margin: 0; padding: 24px; line-height: 1.45; }
  h1 { font-size: 1.35rem; margin: 0 0 6px; }
  .summary { font-size: 1rem; margin: 12px 0 20px; padding: 12px 14px; background: #f1f5f9; border-left: 4px solid #0284c7; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; }
  .kpi .l { font-size: 0.72rem; text-transform: uppercase; color: #475569; }
  .kpi .v { font-size: 1.35rem; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f8fafc; }
</style>
</head>
<body>
  <h1>NEXUS Node.js 24 Programme — Executive Summary</h1>
  <div class="summary">
    <strong>${done} of ${total} services (${pct}%)</strong> have completed migration to Node.js 24. ${blocked.length} service(s) are currently blocked awaiting sign-off or remediation.
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">Total Services</div><div class="v">${total}</div></div>
    <div class="kpi"><div class="l">Completed</div><div class="v">${done}</div></div>
    <div class="kpi"><div class="l">Blocked</div><div class="v">${blocked.length}</div></div>
    <div class="kpi"><div class="l">Active Slot</div><div class="v">${escHtml(status.activeService ?? 'Idle')}</div></div>
  </div>
  <h2>Blocked / Escalated Services</h2>
  <table>
    <thead><tr><th scope="col">Service</th><th scope="col">Upgrade Path</th><th scope="col">Reason</th></tr></thead>
    <tbody>${blockedRows}</tbody>
  </table>
</body>
</html>
`;
}
