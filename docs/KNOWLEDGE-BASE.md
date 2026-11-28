# Version knowledge base

File: `data/knowledge-base.json` (104 entries, KB-001 to KB-104). Official wording for KB-036 to KB-104: `data/knowledge-base-details.json`. Id map from the research numbering: `docs/KB-ID-MAP.md`. Loaded by `src/kb/index.ts`. Checked by `test/kb.test.ts`.

A recipe says how to change code. The knowledge base says which changes apply when moving between Node.js majors.
Researched majors, from official pages read on 28 Nov 2026 (earlier entries remain as dated in the file): 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26.
Supported upgrades are from Node 14, 15, 16, 17, 18, 19, 20, 21, 22, or 23 to Node 24. `nexus plan --from 18 --to 24` evaluates 19 through 24. `nexus plan --from 14 --to 24` evaluates 15 through 24, including the Node 17 OpenSSL 3.0 entry. Node 14 is a supported source; the plan starts at the next major. Majors above 26 are unresearched and are never guessed.

## Entry fields
`id` (KB-nnn, unique), `title`, `introducedIn` (Node major, or null for continuous items), `scope` (`major` or `continuous`),
`category` (api-removal, deprecation, behaviour, security, platform, tooling), `classification` (must-fix, requires-testing, recommended, no-action),
`evidence` (`verified` or `second-hand`), `source` (official URL where possible), `detectRuleIds` (rules in `src/detect/rules.ts`), `action`.

## Rules for adding or changing entries
1. `verified` only if an official page (nodejs.org release notes or migration guide, npm release notes, AWS documentation) says it. Otherwise `second-hand`, and list it in `docs/OPEN-ITEMS.md`.
2. `must-fix` classification only for confirmed removals.
3. Update `researchedMajors` only after reading the official changelog for that major.
4. A major with no entries is reported in `majorsWithoutEntries`. That does not mean "no changes".
5. Run `npm test`: it checks unique ids, sources, and that every `detectRuleIds` value exists.
6. An entry may have `introducedIn` below the supported sources (KB-032, introduced in 10) or above the target (KB-035, 25). It then never appears in a plan to 24 from those sources; it still names its detect rule so the report register can link a finding to it.
7. When two official pages disagree (KB-033: the deprecations page says documentation-only, the Node 16.0.0 release notes list runtime deprecations for six bindings), the entry says so in its `action` and the item is listed in `docs/OPEN-ITEMS.md`.
8. Entries KB-036 to KB-104 came from `research/kb-proposals` (T26). Their ids are the proposed ids plus 4 (D25). Every source must be on an official host, and `test/kb.test.ts` checks that. Every detect rule from NX-R016 on is named by at least one entry.
9. Only KB-052 is `second-hand` after T26. KB-003, KB-004, KB-005 and KB-008 were verified against official pages (D24). A `second-hand` entry is never shown as proof.
10. The dependency database is not part of the knowledge base: see `docs/DEPENDENCY-COMPAT.md`.
