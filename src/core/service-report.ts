/**
 * The one-page service report (T54, UX design 05-service-report.md; ported from research/capability-design/ux/prototype/render-report.mjs).
 * A VIEW of a `nexus.upgrade/1` envelope: it computes nothing new, so it can be re-rendered offline. Pure: no file system, no clock, no environment.
 *
 * HTML: one self-contained file, inline CSS, no script, no link, no image, no form, no href of any kind, a restrictive CSP meta tag, UTF-8, no BOM,
 * LF only. On screen every open item is listed and the type is readable. Print stays A4 and caps that table at 8 rows (the rest is named in findings.csv).
 * Markdown twin: same sections, up to 50 open-item rows.
 * Escaping (05 section 6): every dynamic value passes clean() (bidi controls removed, control characters to a space, whitespace collapsed, length cap)
 * and then the output-specific escape. A dynamic value is never placed in an attribute, a style, a URL or a comment.
 * Accessibility (06 section 4): one h1, h2 per section, real tables with th, role="status" on the banner, status words not colour alone
 * (the banner border also differs: solid, double, dashed), lang="en".
 */
import type { UpgradeEnvelope } from './upgrade-schemas.js';

type Style = 'win32' | 'posix';

const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

/** Normalise any dynamic string: strip control and bidi-override characters, collapse whitespace, cap the length. */
export function clean(value: unknown, max = 200): string {
  let s = String(value ?? '').replace(BIDI, '').replace(CTRL, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > max) s = s.slice(0, max - 3) + '...';
  return s;
}
/** HTML text escape after clean(). */
export const esc = (value: unknown, max?: number): string => clean(value, max).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** Markdown table cell: escape the characters that change structure, keep it on one line. */
export const mdc = (value: unknown, max?: number): string => clean(value, max).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}[\]#|!~]/g, (c) => '\\' + c);
/** Text for a Markdown code span: a code span cannot hold a backtick, so backtick, < and > become an apostrophe. */
export const cs = (value: unknown, max?: number): string => clean(value, max).replace(/[`<>]/g, "'");

const native = (p: string, style: Style): string => (style === 'win32' ? p.replace(/\//g, '\\') : p);
const sec = (ms: number | undefined): string => (ms === undefined ? '-' : ms < 1000 ? ms + ' ms' : Math.round(ms / 1000) + ' s');
const short = (h: string | null | undefined, n = 16): string => (h ?? '').slice(0, n);
const testWord = (s: string): string => (s === 'passed' ? 'PASSED' : s === 'failed' ? 'FAILED' : 'NOT RUN');

type Compat = UpgradeEnvelope['dependencies']['compat'];
const compatLine = (c: Compat): string => (!c.evaluated || !c.counts
  ? 'not evaluated for this target'
  : `checked ${c.checkedOn} (${c.staleness}); verdicts: ${c.counts.blocker} blocker, ${c.counts.replace} replace, ${c.counts.upgrade} upgrade, ${c.counts.verify} verify, ${c.counts['unknown-package']} unknown package, ${c.counts.supported} supported`);

/** What each deciding rule means, in words (05 section 2). */
export const RULE_TEXT: Record<string, string> = {
  R1: 'tests failed on the target Node, or passed on the old Node and now fail',
  R2: 'tests already fail on the old Node, so NEXUS cannot attribute failures',
  R3: 'a dependency does not allow the target Node, or a native module will not install',
  R4: 'the run stopped before reaching Node 24',
  R5: 'a must-fix finding is still open on the target Node',
  A1: 'tests were not run on the target Node',
  A2: 'at least one must-fix finding is still open',
  A3: 'review items or unproven sites need a person',
  A4: 'a baseline, hop or dependency was accepted by a person or not proven',
  A5: 'the scan was incomplete, or a certificate needs attention',
};

export const MAX_HTML_ITEMS = 8;
export const MAX_MD_ITEMS = 50;

export interface ReportModel {
  e: UpgradeEnvelope;
  hops: string[];
  byHop: Array<UpgradeEnvelope['path']['hops'][number] & { label: string; commit: string | null }>;
  style: Style;
  evDir: string;
  /** Q6: leave the OS user name (run.startedBy) off the page. */
  hideUser: boolean;
}

export function model(env: UpgradeEnvelope, style: Style = 'posix', hideUser = false): ReportModel {
  const hops = env.path.hops.map((h) => `${h.from} to ${h.to}`);
  const byHop = env.path.hops.map((h) => ({ ...h, label: `${h.from} to ${h.to}`, commit: env.changes.commits.find((c) => c.hop === h.index)?.sha ?? null }));
  // Q6 (strict): the engine writes startedBy as the word 'omitted'; a page never shows that as a person.
  return { e: env, hops, byHop, style, evDir: native(env.evidence.dir, style), hideUser: hideUser || env.run.startedBy === 'omitted' };
}

/** Key evidence files whose hash is printed: the report, the final detect, then the hop plans (4 in all for HTML, plus the SBOM for Markdown). */
function keyFilesHtml(e: UpgradeEnvelope): string[] {
  const have = new Set(e.evidence.files.map((f) => f.path));
  const plans = e.evidence.files.map((f) => f.path).filter((p) => /^03-recipes\/hop-\d+\.plan\.json$/.test(p));
  return ['01-discovery/report/report.json', '08-evidence-summary/detect-final.json', ...plans].filter((p) => have.has(p)).slice(0, 4);
}
function keyFilesMd(e: UpgradeEnvelope): string[] {
  const have = new Set(e.evidence.files.map((f) => f.path));
  const plans = e.evidence.files.map((f) => f.path).filter((p) => /^03-recipes\/hop-\d+\.plan\.json$/.test(p));
  return ['01-discovery/report/report.json', '08-evidence-summary/detect-final.json', '08-evidence-summary/sbom-after.json', ...plans].filter((p) => have.has(p)).slice(0, 6);
}

const CSS = `@page{size:A4;margin:11mm}*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:8.2pt/1.24 Arial,"Segoe UI",Helvetica,sans-serif;color:#111;margin:0;max-width:188mm}
h1{font-size:12pt;margin:0 0 1mm}h2{font-size:9pt;margin:2mm 0 .6mm;border-bottom:.3mm solid #444;padding-bottom:.3mm}
.meta{color:#333;margin:0 0 1.5mm}.banner{padding:1.8mm 3mm;margin:1.5mm 0 1mm;font-size:10.5pt}
.banner b{font-size:15pt;letter-spacing:.3mm}.GREEN{border:.9mm solid #1b6e2d;background:#e6f4ea}.AMBER{border:1.4mm double #9a6700;background:#fff6dc}.RED{border:.9mm dashed #a40e26;background:#fde8ea}
table{border-collapse:collapse;width:100%}th,td{border:.2mm solid #777;padding:.35mm 1.1mm;text-align:left;vertical-align:top}th{background:#eee}
.mono{font-family:Consolas,"Courier New",monospace;font-size:7.8pt}.small{font-size:7.4pt;color:#333;margin:.6mm 0}.nw{white-space:nowrap}.sig td{height:8mm}
ul{margin:.5mm 0 0 4mm;padding:0}
tr.must-fix td{background:#fde8ea}tr.requires-testing td{background:#fff6dc}
@media screen{
body{font:15px/1.45 "Segoe UI",Helvetica,Arial,sans-serif;max-width:920px;margin:28px auto;padding:0 20px;background:#f4f5f7}
h1{font-size:22px}h2{font-size:15px;margin:22px 0 8px}
.banner{border-radius:8px}table{background:#fff}
.mono{font-size:13px}.small{font-size:13px}
.print-only{display:none}
}
@media print{.screen-only{display:none}}`;

export function html(m: ReportModel): string {
  const { e } = m;
  const rows = <T,>(arr: T[], fn: (x: T) => string): string => arr.map(fn).join('\n');
  const tr = (cells: string[], cls = ''): string => `<tr${cls ? ` class="${cls}"` : ''}>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
  const sev = (s: string | null | undefined): string => (s === 'must-fix' || s === 'requires-testing' || s === 'verify' || s === 'recommended' ? s : '');
  const itemRow = (o: UpgradeEnvelope['openItems'][number]): string => tr([`<span class="nw">${esc(o.id)}</span>`, `<span class="nw">${esc(o.kind)}</span>`, `<span class="mono">${esc(o.file, 80)}${o.line ? ':' + Number(o.line) : ''}</span>`, `<span class="nw">${esc(o.code || '-')}</span>`, esc(`${o.severity ? o.severity + ': ' : ''}${o.note}`, 110)], sev(o.severity));
  const items = e.openItems.slice(0, MAX_HTML_ITEMS);
  const more = e.openItems.length - items.length;
  const testRow = (label: string, run: UpgradeEnvelope['tests']['baseline']): string => (run
    ? tr([esc(label), run.stages.map((s) => `${esc(s.stage)} ${testWord(s.status)}${s.durationMs ? ' ' + sec(s.durationMs) : ''}`).join('; '), esc(run.provider)])
    : tr([esc(label), 'not run', '-']));
  const fileHash = (p: string): string | undefined => e.evidence.files.find((f) => f.path === p)?.sha256;
  const v = e.verdict ?? 'RED';
  const rule = e.verdictRule ?? 'R4';
  const ruleText = RULE_TEXT[rule] ?? e.verdictReason ?? '';
  const reason = e.verdictReason ?? 'the run ended before a verdict was reached';
  const nodeFrom = e.node.from === null ? 'unknown' : String(e.node.from);
  const comparison = e.tests.target?.comparison ? e.tests.target.comparison.toUpperCase() : 'NOT COMPARABLE';
  const dep = e.dependencies;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NEXUS service report: ${esc(e.service.name, 60)}</title>
<style>${CSS}</style></head><body>
<h1>NEXUS service report: ${esc(e.service.name, 60)}</h1>
<p class="meta">Node ${esc(nodeFrom)} to Node 24 (${esc(e.path.mode)}, ${m.hops.length} hop${m.hops.length === 1 ? '' : 's'}: ${esc(m.hops.join(', '))}) &middot; ticket ${esc(e.run.ticket || 'none')} &middot; run ${esc(e.run.id)} &middot; NEXUS ${esc(e.nexusVersion)} &middot; finished ${esc(e.run.finishedAt)}${m.hideUser ? '' : ` &middot; by ${esc(e.run.startedBy, 40)}`}</p>
<div class="banner ${v}" role="status"><b>${v}</b> &nbsp; Rule ${esc(rule)}: ${esc(ruleText, 160)}.<br>${esc(reason, 200)}. ${v === 'GREEN' ? 'GREEN means NEXUS found nothing it can prove wrong. It is not approval to deploy.' : 'A person must review before this service is certified.'}</div>

<h2>1. What NEXUS changed</h2>
<table><tr><th>Hop</th><th>SAFE recipes on this hop</th><th>Edits</th><th>Commit</th></tr>
${rows(m.byHop, (h) => tr([esc(h.label), esc(h.recipes.length ? h.recipes.map((r) => r.replace('nexus.', '')).join(', ') : 'none for this hop', 120), String(Number(h.edits)), esc(h.commit || 'none')]))}</table>
<p class="small">${Number(e.changes.edits)} edit${e.changes.edits === 1 ? '' : 's'} in ${e.changes.files.length} file${e.changes.files.length === 1 ? '' : 's'}, SAFE sites only: <span class="mono">${esc(e.changes.files.map((f) => `${f.file} (${f.edits})`).join(', '), 400)}</span>. REVIEW and UNPROVEN sites were left unchanged. Nothing was pushed.${e.changes.rolledBack ? ' <b>A write failed and every file was restored.</b>' : ''}</p>

<h2>2. Needs a human (${e.openItems.length})</h2>
<p class="screen-only small">Open upgrade/problems.txt beside this page and click a line to jump to the file. This page lists the same items and does not link out.</p>
<table class="screen-only"><tr><th>Id</th><th>Kind</th><th>Where (file:line)</th><th>Code</th><th>What</th></tr>
${e.openItems.length === 0 ? '<tr><td colspan="5">None.</td></tr>' : rows(e.openItems, (o) => itemRow(o))}
</table>
<table class="print-only"><tr><th>Id</th><th>Kind</th><th>Where (file:line)</th><th>Code</th><th>What</th></tr>
${rows(items, (o) => itemRow(o))}
${more > 0 ? `<tr><td colspan="5">+${more} more in 01-discovery/report/findings.csv</td></tr>` : ''}
${e.openItems.length === 0 ? '<tr><td colspan="5">None.</td></tr>' : ''}</table>

<h2>3. Dependencies and certificates</h2>
<table><tr><th>Check</th><th>Result</th></tr>
${tr(['Dependencies', esc(`lockfile ${dep.lockfileVersion === null ? 'none' : 'v' + dep.lockfileVersion}${dep.partial ? ' (partial)' : ''}; blocked: ${dep.engineBlocked.length ? dep.engineBlocked.map((b) => `${b.name} ${b.version || ''} (engines ${b.enginesNode})`).join(', ') : 'none'}; accepted by a person: ${dep.accepted.join(', ') || 'none'}; native modules to watch: ${dep.native.join(', ') || 'none'}; install scripts: ${dep.installScripts}`, 300)])}
${tr(['Dependency database', esc(compatLine(dep.compat), 220)])}
${tr(['Certificates', esc(`${e.certs.certificates} checked, ${e.certs.weak} weak key, ${e.certs.privateKeys} private key file, ${e.certs.cannotInspect} could not be inspected`)])}</table>

<h2>4. Tests: old Node vs Node 24</h2>
<table><tr><th>Run</th><th>Stages</th><th>Provider</th></tr>
${testRow(`Baseline, Node ${e.tests.baseline ? e.tests.baseline.node : nodeFrom}`, e.tests.baseline)}
${testRow('Target, Node 24', e.tests.target)}</table>
<p class="small">Comparison: <b>${esc(comparison)}</b>. NEXUS records pass or fail per stage, not test counts.</p>

<h2>5. Gates</h2>
<p class="small">${e.gates.map((g) => `${esc(g.id)} <b>${g.status.toUpperCase()}</b>`).join(' &middot; ')}<br>${e.gates.filter((g) => g.status !== 'green').map((g) => `${esc(g.id)}${g.code ? ' (' + esc(g.code) + ')' : ''}: ${esc(g.detail, 100)}`).join(' &middot; ') || 'All gates green.'}</p>

<h2>6. Evidence</h2>
<p class="small">Folder: <span class="mono">${esc(m.evDir, 120)}</span> &middot; ${e.evidence.files.length} files hashed (SHA-256) in <span class="mono">upgrade${m.style === 'win32' ? '\\' : '/'}manifest.json</span>; manifest hash <span class="mono">${esc(short(e.evidence.manifestSha256, 32))}</span><br>
${keyFilesHtml(e).filter((p) => fileHash(p)).map((p) => `<span class="mono">${esc(short(fileHash(p), 12))}</span> ${esc(native(p, m.style), 70)}`).join(' &middot; ')}</p>

<h2>7. Approvals (to be completed by people)</h2>
<table class="sig"><tr><th style="width:44%">Check</th><th>Name</th><th style="width:16%">Date</th><th style="width:22%">Signature</th></tr>
<tr><td>[ ] Open items above reviewed or ticketed</td><td></td><td></td><td></td></tr>
<tr><td>[ ] Diff reviewed: git diff ${esc(short(e.git.startHead, 7))}..${esc(short(e.git.endHead, 7))}</td><td></td><td></td><td></td></tr>
<tr><td>[ ] Tests on Node 24 accepted (section 4)</td><td></td><td></td><td></td></tr></table>

<h2>8. Rollback</h2>
<p class="small">Committed changes stay in git. To undo: <span class="mono">git revert ${esc(e.changes.commits.slice().reverse().map((c) => c.sha).join(' '))}</span> (newest first) on branch <span class="mono">${esc(e.git.branch || '-')}</span>, or return to <span class="mono">${esc(short(e.git.startHead, 7))}</span>. NEXUS does not change engines, .nvmrc, Dockerfile or CI, and never pushes. Baseline logs: <span class="mono">${esc(native('02-baseline-old-node', m.style))}</span>.</p>
<p class="small">This page holds file names, line numbers, counts and hashes only. No source code, no secrets. Generated by NEXUS ${esc(e.nexusVersion)}; if the evidence folder changed after the manifest hash was taken, treat this page as stale.</p>
</body></html>
`;
}

export function markdown(m: ReportModel): string {
  const { e } = m;
  const L: string[] = [];
  const row = (...c: string[]): string => '| ' + c.join(' | ') + ' |';
  const v = e.verdict ?? 'RED';
  const rule = e.verdictRule ?? 'R4';
  const ruleText = RULE_TEXT[rule] ?? e.verdictReason ?? '';
  const reason = e.verdictReason ?? 'the run ended before a verdict was reached';
  const nodeFrom = e.node.from === null ? 'unknown' : String(e.node.from);
  const dep = e.dependencies;
  L.push(`# NEXUS service report: ${mdc(e.service.name, 60)}`, '');
  L.push(`Node ${mdc(nodeFrom)} to Node 24 (${mdc(e.path.mode)}, ${m.hops.length} hops: ${mdc(m.hops.join(', '))}). Ticket ${mdc(e.run.ticket || 'none')}. Run ${mdc(e.run.id)}. NEXUS ${mdc(e.nexusVersion)}. Finished ${mdc(e.run.finishedAt)}${m.hideUser ? '' : ` by ${mdc(e.run.startedBy, 40)}`}.`, '');
  L.push(`## Verdict: ${v}`, '', `**Rule ${mdc(rule)}:** ${mdc(ruleText, 160)}.`, '', `${mdc(reason, 200)}. ${v === 'GREEN' ? 'GREEN means NEXUS found nothing it can prove wrong. It is not approval to deploy.' : 'A person must review before this service is certified.'}`, '');
  L.push('## 1. What NEXUS changed', '', row('Hop', 'SAFE recipes on this hop', 'Edits', 'Commit'), row('---', '---', '---', '---'));
  for (const h of m.byHop) L.push(row(mdc(h.label), mdc(h.recipes.length ? h.recipes.map((r) => r.replace('nexus.', '')).join(', ') : 'none for this hop', 120), String(Number(h.edits)), mdc(h.commit || 'none')));
  L.push('', `${Number(e.changes.edits)} edits in ${e.changes.files.length} files (SAFE sites only): ${e.changes.files.map((f) => `\`${cs(f.file, 80)}\` (${Number(f.edits)})`).join(', ')}. REVIEW and UNPROVEN sites were left unchanged. Nothing was pushed.${e.changes.rolledBack ? ' **A write failed and every file was restored.**' : ''}`, '');
  L.push(`## 2. Needs a human (${e.openItems.length})`, '', row('Id', 'Kind', 'Where (file:line)', 'Code', 'What'), row('---', '---', '---', '---', '---'));
  for (const o of e.openItems.slice(0, MAX_MD_ITEMS)) L.push(row(mdc(o.id), mdc(o.kind), `\`${cs(o.file, 80)}${o.line ? ':' + Number(o.line) : ''}\``, mdc(o.code || '-'), mdc(`${o.severity ? o.severity + ': ' : ''}${o.note}`, 110)));
  if (e.openItems.length > MAX_MD_ITEMS) L.push(row(`+${e.openItems.length - MAX_MD_ITEMS} more in 01-discovery/report/findings.csv`, '', '', '', ''));
  if (e.openItems.length === 0) L.push(row('None.', '', '', '', ''));
  L.push('', '## 3. Dependencies and certificates', '');
  L.push(`- Dependencies: lockfile ${dep.lockfileVersion === null ? 'none' : 'v' + dep.lockfileVersion}${dep.partial ? ' (partial)' : ''}; blocked: ${dep.engineBlocked.length ? dep.engineBlocked.map((b) => mdc(`${b.name} ${b.version || ''}`)).join(', ') : 'none'}; accepted by a person: ${dep.accepted.map((a) => mdc(a)).join(', ') || 'none'}; native modules to watch: ${dep.native.map((a) => mdc(a)).join(', ') || 'none'}; install scripts: ${dep.installScripts}.`);
  L.push(`- Dependency database: ${mdc(compatLine(dep.compat), 220)}.`);
  L.push(`- Certificates: ${e.certs.certificates} checked, ${e.certs.weak} weak key, ${e.certs.privateKeys} private key file, ${e.certs.cannotInspect} could not be inspected.`, '');
  L.push('## 4. Tests: old Node vs Node 24', '', row('Run', 'Stages', 'Provider'), row('---', '---', '---'));
  const runs: Array<[string, UpgradeEnvelope['tests']['baseline']]> = [[`Baseline, Node ${e.tests.baseline ? e.tests.baseline.node : nodeFrom}`, e.tests.baseline], ['Target, Node 24', e.tests.target]];
  for (const [label, run] of runs) {
    L.push(row(mdc(label), run ? run.stages.map((s) => `${mdc(s.stage)} ${testWord(s.status)}${s.durationMs ? ' ' + sec(s.durationMs) : ''}`).join('; ') : 'not run', run ? mdc(run.provider) : '-'));
  }
  L.push('', `Comparison: **${e.tests.target?.comparison ? e.tests.target.comparison.toUpperCase() : 'NOT COMPARABLE'}**. NEXUS records pass or fail per stage, not test counts.`, '');
  L.push('## 5. Gates', '', row('Gate', 'Status', 'Detail', 'Code'), row('---', '---', '---', '---'));
  for (const g of e.gates) L.push(row(mdc(g.id), g.status.toUpperCase(), mdc(g.detail, 90), mdc(g.code || '')));
  L.push('', '## 6. Evidence', '', `Folder: \`${cs(m.evDir, 120)}\`. ${e.evidence.files.length} files hashed (SHA-256) in \`upgrade/manifest.json\`; manifest hash \`${cs(short(e.evidence.manifestSha256, 32))}\`.`, '');
  for (const p of keyFilesMd(e)) {
    const f = e.evidence.files.find((x) => x.path === p);
    if (f) L.push(`- \`${cs(short(f.sha256))}\` \`${cs(native(p, m.style), 70)}\``);
  }
  L.push('', '## 7. Approvals (to be completed by people)', '', row('Check', 'Name', 'Date', 'Signature'), row('---', '---', '---', '---'));
  L.push(row('[ ] Open items above reviewed or ticketed', '', '', ''));
  L.push(row(`[ ] Diff reviewed: git diff ${mdc(short(e.git.startHead, 7))}..${mdc(short(e.git.endHead, 7))}`, '', '', ''));
  L.push(row('[ ] Tests on Node 24 accepted (section 4)', '', '', ''), '');
  L.push('## 8. Rollback', '', `Committed changes stay in git. To undo: \`git revert ${cs(e.changes.commits.slice().reverse().map((c) => c.sha).join(' '))}\` (newest first) on branch \`${cs(e.git.branch || '-', 60)}\`, or return to \`${cs(short(e.git.startHead, 7))}\`. NEXUS does not change engines, .nvmrc, Dockerfile or CI, and never pushes. Baseline logs: \`${native('02-baseline-old-node', m.style)}\`.`, '');
  L.push('This page holds file names, line numbers, counts and hashes only. No source code, no secrets. If the evidence folder changed after the manifest hash was taken, treat this page as stale.', '');
  return L.join('\n');
}

export interface RenderedReport { html: string; md: string }

/** Render both files. `platform` decides how the evidence folder is printed (native form of the machine that renders, 05 section 7). */
export function renderServiceReport(env: UpgradeEnvelope, opts: { platform?: string; hideUser?: boolean } = {}): RenderedReport {
  const m = model(env, opts.platform === 'win32' ? 'win32' : 'posix', opts.hideUser === true);
  return { html: html(m), md: markdown(m) };
}

/** The checks of 05 section 6 as a function: returns the names of the rules a rendered page breaks (empty when it is clean). */
export function reportViolations(rendered: RenderedReport): string[] {
  const out: string[] = [];
  const both = rendered.html + rendered.md;
  if (/<(script|link|img|iframe|object|embed|form)\b/i.test(rendered.html)) out.push('forbidden-tag');
  if (/<[^>]*\bon[a-z]+\s*=/i.test(rendered.html)) out.push('event-handler');
  if (/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/.test(both)) out.push('bidi-character');
  if (/\r/.test(both)) out.push('carriage-return');
  if (/\bhttps?:\/\//i.test(rendered.html)) out.push('url');
  if (/<[^>]*\b(href|src)\s*=/i.test(rendered.html)) out.push('href-or-src');
  if (both.charCodeAt(0) === 0xfeff) out.push('bom');
  return out;
}
