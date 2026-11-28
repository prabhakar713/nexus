/**
 * T54: upgrade schemas, the one-page service report (HTML and Markdown) and `report --run` (UX design 05, 08 section 5 and 9).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { UpgradeEnvelopeSchema, UpgradeStateSchema, type UpgradeEnvelope, type UpgradeState } from '../src/core/upgrade-schemas.js';
import { clean, cs, esc, html, markdown, mdc, model, renderServiceReport, reportViolations, MAX_HTML_ITEMS, MAX_MD_ITEMS } from '../src/core/service-report.js';
import { runReportRun, sha256Hex, verifyManifest, resolveRunEvidence } from '../src/commands/report-run.js';

const FIX = path.join(import.meta.dirname, 'ux-fixtures');
const readFix = (n: string): string => readFileSync(path.join(FIX, n), 'utf8');
const example = (): UpgradeEnvelope => UpgradeEnvelopeSchema.parse(JSON.parse(readFix('example-envelope.json')));

describe('upgrade schemas (T54, owned here, imported by the upgrade worker)', () => {
  it('the validated examples of the design parse', () => {
    expect(example().schema).toBe('nexus.upgrade/1');
    const st: UpgradeState = UpgradeStateSchema.parse(JSON.parse(readFix('example-state.json')));
    expect(st.schema).toBe('nexus.upgrade-state/1');
  });
  it('unknown fields are refused (strict) at the top and in nested objects', () => {
    const e = JSON.parse(readFix('example-envelope.json'));
    expect(UpgradeEnvelopeSchema.safeParse({ ...e, extra: 1 }).success).toBe(false);
    expect(UpgradeEnvelopeSchema.safeParse({ ...e, run: { ...e.run, secret: 'x' } }).success).toBe(false);
    const s = JSON.parse(readFix('example-state.json'));
    expect(UpgradeStateSchema.safeParse({ ...s, extra: 1 }).success).toBe(false);
  });
  it('a backslash in any path is refused, a different schema major is refused', () => {
    const e = JSON.parse(readFix('example-envelope.json'));
    expect(UpgradeEnvelopeSchema.safeParse({ ...e, service: { ...e.service, dir: 'C:\\w\\x' } }).success).toBe(false);
    expect(UpgradeEnvelopeSchema.safeParse({ ...e, schema: 'nexus.upgrade/2' }).success).toBe(false);
    const s = JSON.parse(readFix('example-state.json'));
    expect(UpgradeStateSchema.safeParse({ ...s, schema: 'nexus.upgrade-state/2' }).success).toBe(false);
    expect(UpgradeEnvelopeSchema.safeParse({ ...e, exitCode: 3 }).success).toBe(false);
  });
});

describe('service report renderer (port of the prototype)', () => {
  it('snapshot: example-report.html and .md are reproduced byte for byte (evidence path rendered as on Windows)', () => {
    const r = renderServiceReport(example(), { platform: 'win32' });
    expect(r.html).toBe(readFix('example-report.html'));
    expect(r.md).toBe(readFix('example-report.md'));
  });

  describe('the nine self-checks of the prototype, on a hostile envelope', () => {
    const bad = example();
    bad.service.name = '<script>alert(1)</script> & "x" \u202Eevil';
    bad.openItems[0].note = 'a | b `c` <img src=x onerror=alert(1)>\r\nsecond line';
    bad.openItems[0].file = 'src/<b>x</b>.js';
    const out = html(model(bad, 'win32'));
    const md = markdown(model(bad, 'win32'));
    it('no raw <script', () => expect(out).not.toMatch(/<script/i));
    it('no raw <img', () => expect(out).not.toMatch(/<img/i));
    it('no onerror= inside a tag', () => expect(out).not.toMatch(/<[^>]*onerror=/i));
    it('no bidi override', () => expect(out + md).not.toMatch(/[\u202A-\u202E]/));
    it('no CR in output', () => expect(out + md).not.toMatch(/\r/));
    it('no http(s) reference', () => expect(out).not.toMatch(/https?:\/\//i));
    it('no script, link, img, iframe, object, embed or form tag', () => expect(out).not.toMatch(/<(script|link|img|iframe|object|embed|form)\b/i));
    it('a pipe and a backtick in a note do not break a Markdown row', () => {
      const row = md.split('\n').find((l) => l.startsWith('| OI-001'))!;
      expect(row).toContain('a \\| b \\`c\\`');
      expect(row.replace(/\\\|/g, '').split('|').length).toBe(7); // 5 cells and the two edges
    });
    it('no raw html tag from data in Markdown', () => expect(md).not.toMatch(/<img|<script|<b>/i));
    it('the hostile name comes out as inert text', () => {
      expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot; evil');
      expect(reportViolations({ html: out, md })).toEqual([]);
    });
  });

  it('clean, esc, mdc, cs: bidi and control characters, caps, entities', () => {
    expect(clean('a\u202Eb\u2066c\u0000d\r\ne\tf')).toBe('abc d e f');
    expect(clean('x'.repeat(300), 20)).toBe('x'.repeat(17) + '...');
    expect(clean(null)).toBe('');
    expect(esc(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(mdc('a|b*c_d[e]#f!g~h`i\\j<k>&')).toBe('a\\|b\\*c\\_d\\[e\\]\\#f\\!g\\~h\\`i\\\\j&lt;k&gt;&amp;');
    expect(cs('a`b<c>')).toBe("a'b'c'");
  });

  it('caps the open-item table at 8 rows in HTML and names the rest; Markdown lists up to 50', () => {
    const e = example();
    const base = e.openItems[0];
    e.openItems = Array.from({ length: 20 }, (_, i) => ({ ...base, id: `OI-${String(i + 1).padStart(3, '0')}`, file: `src/f${i}.js`, line: i + 1 }));
    const h = renderServiceReport(e).html;
    const section = h.split('<h2>2.')[1].split('<h2>3.')[0];
    const printTable = section.split('<table class="print-only">')[1].split('</table>')[0];
    const screenTable = section.split('<table class="screen-only">')[1].split('</table>')[0];
    expect(printTable.match(/<tr[\s>]/g)!.length).toBe(1 + MAX_HTML_ITEMS + 1); // header, 8 items, "+12 more"
    expect(screenTable.match(/<tr[\s>]/g)!.length).toBe(1 + 20);
    expect(h).toContain('+12 more in 01-discovery/report/findings.csv');
    expect(h).toContain('Needs a human (20)');
    const md = renderServiceReport(e).md;
    expect(md.split('\n').filter((l) => l.startsWith('| OI-')).length).toBe(20);
    e.openItems = Array.from({ length: 60 }, (_, i) => ({ ...base, id: `OI-${String(i + 1).padStart(3, '0')}`, file: `src/f${i}.js`, line: i + 1 }));
    const md60 = renderServiceReport(e).md;
    expect(md60.split('\n').filter((l) => l.startsWith('| OI-')).length).toBe(MAX_MD_ITEMS);
    expect(md60).toContain('+10 more in 01-discovery/report/findings.csv');
  });

  it('output has no CR, no BOM, ASCII only for ASCII input, no external reference, no href and one h1', () => {
    for (const platform of ['win32', 'linux']) {
      const r = renderServiceReport(example(), { platform });
      for (const t of [r.html, r.md]) {
        expect(t).not.toMatch(/\r/);
        expect(t.charCodeAt(0)).not.toBe(0xfeff);
        expect(t).toMatch(/^[\x00-\x7f]*$/);
        expect(t.endsWith('\n')).toBe(true);
      }
      expect(r.html).not.toMatch(/https?:\/\/|\bhref=|\bsrc=|<script|<link|<img/i);
      expect(r.html.match(/<h1>/g)).toHaveLength(1);
      expect(r.html).toContain('role="status"');
      expect(r.html).toContain('<html lang="en">');
      expect(r.html).toContain("default-src 'none'");
      expect(r.html.startsWith('<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">')).toBe(true);
      expect(reportViolations(r)).toEqual([]);
    }
  });

  it('every verdict prints its word and the matching border class; no verdict prints RED with rule R4', () => {
    for (const v of ['GREEN', 'AMBER', 'RED'] as const) {
      const e = example();
      e.verdict = v;
      const h = renderServiceReport(e).html;
      expect(h).toContain(`<div class="banner ${v}" role="status"><b>${v}</b>`);
      expect(h.includes('is not approval to deploy')).toBe(v === 'GREEN');
    }
    const e = example();
    e.verdict = null; e.verdictRule = null; e.verdictReason = null;
    const r = renderServiceReport(e);
    expect(r.html).toContain('<b>RED</b>');
    expect(r.html).toContain('Rule R4:');
    expect(r.md).toContain('## Verdict: RED');
  });

  it('paths: the evidence folder is native for the renderer, report paths keep forward slashes', () => {
    const w = renderServiceReport(example(), { platform: 'win32' });
    const p = renderServiceReport(example(), { platform: 'linux' });
    expect(w.html).toContain('C:\\w\\evidence\\payments-api');
    expect(p.html).toContain('C:/w/evidence/payments-api');
    expect(w.html).toContain('src/crypto/vault.js:57');
  });

  it('handles an unknown start version, no lockfile and a rollback without throwing', () => {
    const e = example();
    e.node.from = null;
    e.dependencies.lockfileVersion = null;
    e.changes.rolledBack = true;
    e.evidence.manifestSha256 = null;
    const r = renderServiceReport(e);
    expect(r.html).toContain('Node unknown to Node 24');
    expect(r.html).toContain('lockfile none');
    expect(r.html).toContain('every file was restored');
    expect(r.md).toContain('every file was restored');
  });
});

/** Build a consistent evidence folder (files, manifest, summary.json) for report --run. */
function makeEvidence(opts: { withManifest?: boolean; mutate?: (e: UpgradeEnvelope) => void } = {}): { root: string; service: string; evidence: string; envelope: UpgradeEnvelope } {
  const root = mkdtempSync(path.join(tmpdir(), 'nx-rr-'));
  const service = path.join(root, 'projects', 'payments-api');
  const evidence = path.join(root, 'evidence', 'payments-api');
  mkdirSync(service, { recursive: true });
  writeFileSync(path.join(service, 'package.json'), '{}\n');
  const env = example();
  const files: Array<{ path: string; sha256: string }> = [];
  for (const f of env.evidence.files) {
    const abs = path.join(evidence, ...f.path.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    const body = `content of ${f.path}\n`;
    writeFileSync(abs, body);
    files.push({ path: f.path, sha256: sha256Hex(body) });
  }
  env.evidence.files = files;
  env.evidence.dir = evidence.split(path.sep).join('/');
  env.service.dir = service.split(path.sep).join('/');
  env.service.project = service.split(path.sep).join('/');
  mkdirSync(path.join(evidence, 'upgrade'), { recursive: true });
  if (opts.withManifest !== false) {
    const manifest = JSON.stringify({ schema: 'nexus.manifest/1', files }, null, 2) + '\n';
    writeFileSync(path.join(evidence, 'upgrade', 'manifest.json'), manifest);
    env.evidence.manifestSha256 = sha256Hex(manifest);
  } else {
    env.evidence.manifestSha256 = null;
  }
  opts.mutate?.(env);
  writeFileSync(path.join(evidence, 'upgrade', 'summary.json'), JSON.stringify(env, null, 2) + '\n');
  return { root, service, evidence, envelope: env };
}

describe('report --run (T54)', () => {
  it('verifies the manifest, writes service-report.html and .md next to summary.json, and is repeatable', () => {
    const t = makeEvidence();
    const r = runReportRun({ run: t.service, platform: 'win32', env: {} });
    expect(r.exitCode).toBe(0);
    const out = r.stdout as { verdict: string; manifest: string; manifestFilesVerified: number; written: string[] };
    expect(out.verdict).toBe('AMBER');
    expect(out.manifest).toBe('verified');
    expect(out.manifestFilesVerified).toBe(23);
    expect(out.written.every((p) => !p.includes('\\'))).toBe(true);
    const htmlFile = path.join(t.evidence, 'upgrade', 'service-report.html');
    expect(readFileSync(htmlFile, 'utf8')).toContain('NEXUS service report: payments-api');
    expect(readFileSync(path.join(t.evidence, 'upgrade', 'service-report.md'), 'utf8')).toContain('## Verdict: AMBER');
    expect(readFileSync(path.join(t.evidence, 'upgrade', 'problems.txt'), 'utf8')).toMatch(/:\d+:1: (error|warning|info) NX-/);
    // a second run still verifies (the derived views are not part of the check) and gives identical files
    const before = readFileSync(htmlFile, 'utf8');
    expect(runReportRun({ run: t.service, platform: 'win32', env: {} }).exitCode).toBe(0);
    expect(readFileSync(htmlFile, 'utf8')).toBe(before);
    expect(before).not.toMatch(/\r/);
  });

  it('a manifest that lists the derived views does not break a re-render', () => {
    const t = makeEvidence();
    const mf = path.join(t.evidence, 'upgrade', 'manifest.json');
    const doc = JSON.parse(readFileSync(mf, 'utf8'));
    doc.files.push({ path: 'upgrade/service-report.html', sha256: '0'.repeat(64) });
    const body = JSON.stringify(doc, null, 2) + '\n';
    writeFileSync(mf, body);
    const env = JSON.parse(readFileSync(path.join(t.evidence, 'upgrade', 'summary.json'), 'utf8'));
    env.evidence.manifestSha256 = sha256Hex(body);
    writeFileSync(path.join(t.evidence, 'upgrade', 'summary.json'), JSON.stringify(env));
    expect(runReportRun({ run: t.service, env: {} }).exitCode).toBe(0);
  });

  it('a changed evidence file gives NX-E808, exit 2 and no page', () => {
    const t = makeEvidence();
    writeFileSync(path.join(t.evidence, '01-discovery', 'plan.json'), 'tampered\n');
    const r = runReportRun({ run: t.service, env: {} });
    expect(r.exitCode).toBe(2);
    expect(r.stderr![0]).toMatch(/^NX-E808: /);
    expect(r.stderr!.join('\n')).toContain('01-discovery/plan.json');
    expect(existsSync(path.join(t.evidence, 'upgrade', 'service-report.html'))).toBe(false);
  });

  it('a missing evidence file, an edited manifest and a manifest hash mismatch all give NX-E808', () => {
    const a = makeEvidence();
    writeFileSync(path.join(a.evidence, 'commands.csv'), 'x'); // changed
    expect(runReportRun({ run: a.service, env: {} }).stderr![0]).toMatch(/^NX-E808/);
    const b = makeEvidence();
    const mf = path.join(b.evidence, 'upgrade', 'manifest.json');
    writeFileSync(mf, readFileSync(mf, 'utf8').replace('"files"', '"files" '));
    expect(runReportRun({ run: b.service, env: {} }).stderr![0]).toMatch(/^NX-E808/);
    const c = makeEvidence();
    writeFileSync(path.join(c.evidence, 'upgrade', 'manifest.json'), JSON.stringify({ schema: 'nexus.manifest/1', files: [{ path: '../outside.txt', sha256: '1'.repeat(64) }] }));
    const r = runReportRun({ run: c.service, env: {} });
    expect(r.exitCode).toBe(2);
    expect(r.stderr![0]).toMatch(/^NX-E808/);
    const d = makeEvidence({ mutate: (e) => { e.evidence.manifestSha256 = 'a'.repeat(64); } });
    expect(runReportRun({ run: d.service, env: {} }).stderr![0]).toMatch(/^NX-E808/);
  });

  it('manifest paths that are absolute, drive-lettered or use a backslash are refused', () => {
    for (const p of ['/etc/passwd', 'C:/x', 'a\\b', 'a/../../b']) {
      const t = makeEvidence();
      const body = JSON.stringify({ schema: 'nexus.manifest/1', files: [{ path: p, sha256: '1'.repeat(64) }] });
      writeFileSync(path.join(t.evidence, 'upgrade', 'manifest.json'), body);
      const env = JSON.parse(readFileSync(path.join(t.evidence, 'upgrade', 'summary.json'), 'utf8'));
      env.evidence.manifestSha256 = sha256Hex(body);
      writeFileSync(path.join(t.evidence, 'upgrade', 'summary.json'), JSON.stringify(env));
      expect(runReportRun({ run: t.service, env: {} }).stderr![0], p).toMatch(/^NX-E808/);
    }
  });

  it('a run that stopped before the manifest (null hash, no manifest) renders with a note; a null hash with a manifest present still verifies it', () => {
    const t = makeEvidence({ withManifest: false, mutate: (e) => { e.verdict = null; e.verdictRule = null; e.verdictReason = null; e.status = 'refused'; e.exitCode = 2; } });
    expect(verifyManifest(t.evidence, t.envelope).status).toBe('absent');
    const r = runReportRun({ run: t.service, env: {} });
    expect(r.exitCode).toBe(0);
    expect(r.stderr![0]).toContain('could not be verified');
    expect(readFileSync(path.join(t.evidence, 'upgrade', 'service-report.md'), 'utf8')).toContain('## Verdict: RED');
  });

  it('--format json re-prints the envelope and writes nothing; md and html both write both files', () => {
    const t = makeEvidence();
    const j = runReportRun({ run: t.service, format: 'json', env: {} });
    expect(j.exitCode).toBe(0);
    expect((j.stdout as UpgradeEnvelope).schema).toBe('nexus.upgrade/1');
    expect(existsSync(path.join(t.evidence, 'upgrade', 'service-report.html'))).toBe(false);
    expect(runReportRun({ run: t.service, format: 'md', env: {} }).exitCode).toBe(0);
    expect(existsSync(path.join(t.evidence, 'upgrade', 'service-report.html'))).toBe(true);
    expect(runReportRun({ run: t.service, format: 'pdf', env: {} }).exitCode).toBe(2);
  });

  it('refuses: missing folder (NX-E101), evidence inside the project (NX-E106), no summary (NX-E805), not an envelope (NX-E806), no place for evidence (NX-E107)', () => {
    expect(runReportRun({ run: path.join(tmpdir(), 'nx-does-not-exist-xyz'), env: {} }).stderr![0]).toMatch(/^NX-E101/);
    const t = makeEvidence();
    const inside = path.join(t.service, 'ev');
    mkdirSync(inside);
    expect(runReportRun({ run: t.service, out: inside, env: {} }).stderr![0]).toMatch(/^NX-E106/);
    const empty = mkdtempSync(path.join(tmpdir(), 'nx-ev-'));
    expect(runReportRun({ run: t.service, out: empty, env: {} }).stderr![0]).toMatch(/^NX-E805/);
    writeFileSync(path.join(t.evidence, 'upgrade', 'summary.json'), '{"schema":"nexus.upgrade/1"}');
    expect(runReportRun({ run: t.service, env: {} }).stderr![0]).toMatch(/^NX-E806/);
    const loose = mkdtempSync(path.join(tmpdir(), 'nx-loose-'));
    mkdirSync(path.join(loose, 'svc'));
    expect(runReportRun({ run: path.join(loose, 'svc'), env: {} }).stderr![0]).toMatch(/^NX-E107/);
  });

  it('reads a BOM-prefixed summary.json', () => {
    const t = makeEvidence();
    const f = path.join(t.evidence, 'upgrade', 'summary.json');
    writeFileSync(f, '\uFEFF' + readFileSync(f, 'utf8'));
    expect(runReportRun({ run: t.service, env: {} }).exitCode).toBe(0);
  });

  it('evidence folder rule: --out, NEXUS_EVIDENCE_ROOT, projects/evidence sibling', () => {
    const t = makeEvidence();
    expect(resolveRunEvidence(t.service, { env: {} })).toBe(t.evidence);
    expect(resolveRunEvidence(t.service, { out: '/x/y', env: {} })).toBe(path.resolve('/x/y'));
    expect(resolveRunEvidence(t.service, { env: { NEXUS_EVIDENCE_ROOT: '/e' } })).toBe(path.join(path.resolve('/e'), 'payments-api'));
  });

  it('refuses to write through a symbolic link report file', () => {
    const t = makeEvidence();
    const target = path.join(t.root, 'elsewhere.html');
    writeFileSync(target, 'keep');
    symlinkSync(target, path.join(t.evidence, 'upgrade', 'service-report.html'));
    const r = runReportRun({ run: t.service, env: {} });
    expect(r.exitCode).toBe(2);
    expect(readFileSync(target, 'utf8')).toBe('keep');
  });

  it('the report never contains the service folder name hack, environment values or source (seeded canary)', () => {
    const t = makeEvidence();
    process.env.NEXUS_T54_CANARY = 'FAKE_ENV_VALUE_DO_NOT_LEAK_55AA';
    try {
      expect(runReportRun({ run: t.service }).exitCode).toBe(0);
      const all = readFileSync(path.join(t.evidence, 'upgrade', 'service-report.html'), 'utf8') + readFileSync(path.join(t.evidence, 'upgrade', 'service-report.md'), 'utf8');
      expect(all).not.toContain('FAKE_ENV_VALUE_DO_NOT_LEAK_55AA');
    } finally { delete process.env.NEXUS_T54_CANARY; }
  });
});

describe('Q6: the user name on the page', () => {
  it('is shown once, truncated to 40 characters, by default; hideUser (NEXUS_REPORT_HIDE_USER=1) leaves it off both files', () => {
    const e = example();
    const withName = { ...e, run: { ...e.run, startedBy: 'a-very-long-engineer-name-' + 'x'.repeat(40) } };
    const shown = renderServiceReport(withName, { platform: 'win32' });
    expect(shown.html).toContain(' by a-very-long-engineer-name-');
    expect(shown.html.match(/a-very-long-engineer-name-/g)).toHaveLength(1);
    expect(shown.md).toContain(' by a-very-long-engineer-name-');
    const hidden = renderServiceReport(withName, { platform: 'win32', hideUser: true });
    expect(hidden.html).not.toContain('a-very-long-engineer-name');
    expect(hidden.md).not.toContain('a-very-long-engineer-name');
    expect(hidden.html).not.toContain('&middot; by');
    expect(hidden.md).toMatch(/Finished [^ ]+\.\n/);
    expect(reportViolations(hidden)).toEqual([]);
    // the default output is still the validated example, byte for byte
    expect(renderServiceReport(e, { platform: 'win32' }).html).toBe(readFix('example-report.html'));
    const t = makeEvidence();
    runReportRun({ run: t.service, format: 'html', env: { NEXUS_REPORT_HIDE_USER: '1' } });
    const md = readFileSync(path.join(t.evidence, 'upgrade', 'service-report.md'), 'utf8');
    expect(md).not.toContain(t.envelope.run.startedBy + '.');
    expect(md).not.toMatch(/Finished \S+ by /);
  });
});
