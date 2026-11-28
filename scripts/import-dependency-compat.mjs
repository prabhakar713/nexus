// Developer tool, not part of `npm run verify` and not shipped behaviour: rebuilds data/dependency-compat.json
// from the research database. Usage: node scripts/import-dependency-compat.mjs <path to research/dependency-db/dependency-compat.json>
// It is a projection: every record field NEXUS reads is kept unchanged; the bulky per-major tables (oldMajors.table) and the
// per-Node minimum-version table (minVersionByNode) are dropped. Nothing is added, rounded or re-judged.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2];
if (!src) { console.error('usage: node scripts/import-dependency-compat.mjs <dependency-compat.json>'); process.exit(2); }
const db = JSON.parse(readFileSync(src, 'utf8'));
const out = {
  schemaVersion: db.schemaVersion,
  title: db.title,
  checkedOn: db.checkedOn,
  statusDisclaimer: db.statusDisclaimer,
  projection: 'Projection of the research database (schemaVersion ' + db.schemaVersion + ', checked ' + db.checkedOn + '). Kept unchanged: every field below. Dropped: oldMajors.table and minVersionByNode (bulk, registry-derived). See docs/DEPENDENCY-COMPAT.md.',
  nodeFacts: db.nodeFacts,
  generalSources: db.generalSources,
  records: db.records.map((r) => ({
    name: r.name, category: r.category, repository: r.repository,
    latest: { version: r.latest.version, publishedOn: r.latest.publishedOn, enginesNode: r.latest.enginesNode, npmDeprecated: r.latest.npmDeprecated, registryUrl: r.latest.registryUrl },
    native: { value: r.native.value, note: r.native.note ?? null },
    installScripts: { hasInstallScript: r.installScripts.hasInstallScript, scripts: r.installScripts.scripts, prebuildMechanism: r.installScripts.prebuildMechanism },
    node24Support: r.node24Support, node24Basis: r.node24Basis, node24Scope: r.node24Scope, node24Evidence: r.node24Evidence,
    registryEnginesAdmitNode24: r.registryEnginesAdmitNode24,
    deprecation: r.deprecation, knownIssues: r.knownIssues,
    oldMajorNotes: r.oldMajors?.notes ?? [], typicalOnNode14or16: r.oldMajors?.typicalOnNode14or16 ?? null,
    recommendedAction: r.recommendedAction, risk: r.risk, bankImpact: r.bankImpact, evidenceLevel: r.evidenceLevel,
    empiricalSmokeTests: (r.empiricalSmokeTests ?? []).map((t) => ({ spec: t.spec, install: t.install, load: t.load, error: t.error ?? null, host: t.host })),
    nexusMatchRules: r.nexusMatchRules, checkedOn: r.checkedOn,
  })),
  topRiskForBank: db.topRiskForBank,
  oldMajorsCannotRunOnNode24: db.oldMajorsCannotRunOnNode24,
  empiricalTests: db.empiricalTests,
};
writeFileSync(new URL('../data/dependency-compat.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log('records:', out.records.length);
