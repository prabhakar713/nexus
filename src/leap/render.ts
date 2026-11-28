import type { LeapCheckReport } from './check.js';

/** `--format text` of `leap check`: the same facts as the JSON, as a table. No URL, no host, no integrity value. */
export function renderLeapText(r: LeapCheckReport): string {
  const L: string[] = [];
  L.push(`nexus leap check: ${r.service.packageName ?? '(no package name)'} [${r.service.dirName}]`);
  L.push(`target Node ${r.target}; lockfile version ${r.lockfile.lockfileVersion}${r.lockfile.lockfileVersion === 1 ? ' (partial)' : ''}, ${r.lockfile.packages} packages`);
  const age = r.catalog.ageDays === null ? 'date is in the future' : `${r.catalog.ageDays} days old, limit ${r.catalog.maxAgeDays}`;
  L.push(`catalog: ${r.catalog.file}, ${r.catalog.packageCount} packages, exported ${r.catalog.exportedAt} (${age})${r.catalog.stale ? ' STALE' : ''}`);
  L.push(r.depdb === null ? 'dependency database: none given' : `dependency database: ${r.depdb.file}, ${r.depdb.entryCount} entries`);
  L.push(`.npmrc: ${r.npmrc.present ? 'present in the project' : 'not present'} (its content is never read)`);
  L.push('');
  const header = ['name', 'installed', 'host', 'in catalog', 'target', 'verdict', 'reasons', 'info'];
  const rows = r.dependencies.map((d) => [
    d.name, d.installed ?? '?', d.hostClass, `${d.inCatalog}/${d.installedInLeap}`, d.recommendedTarget === null ? '-' : `${d.recommendedTarget} ${d.targetInLeap === 'yes' ? 'in LEAP' : 'not in LEAP'}`,
    d.verdict, d.reasons.join(',') || '-', d.info.join(',') || '-',
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
  L.push(line(header));
  for (const row of rows) L.push(line(row));
  L.push('');
  const v = r.summary.verdicts;
  L.push(`${r.summary.checked} checked (${r.summary.direct} direct, ${r.summary.transitive} transitive): ok ${v.ok}, review ${v.review}, blocked ${v.blocked}, unknown ${v.unknown}`);
  for (const w of r.warnings) L.push(`warning ${w.code}${w.detail ? ' ' + Object.entries(w.detail).map(([k, val]) => `${k}=${String(val)}`).join(' ') : ''}`);
  for (const n of r.notes) L.push(`note ${n.code}`);
  L.push(`verdict ${r.verdict}, complete ${r.complete ? 'yes' : 'no'}`);
  return L.join('\n') + '\n';
}
