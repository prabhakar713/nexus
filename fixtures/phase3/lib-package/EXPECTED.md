# lib-package: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. A CommonJS library, no servers. `service.kind` is `library` (no routes, consumers or jobs; `exports` or `main` present). `nexus inventory <dir>`:

Sort order: category order from SPEC (public-export before entry-point), then file, then line, then `attrs.name` by UTF-16 code unit (so `add` < `fetchRate` < `formatAmount`; uppercase sorts before lowercase, which is why `VERSION` is placed by file:line first).

| id | category | kind | conf | file:line | attrs |
|---|---|---|---|---|---|
| INV-001 | public-export | cjs-export | SAFE | src/index.js:14 | name `add`, exportKind function, arity 2, async false, definedAt `src/math.js:3` (re-exported through `require('./math')`, followed one relative hop) |
| INV-002 | public-export | cjs-export | SAFE | src/index.js:14 | `fetchRate`, function, arity 3, async **true**, definedAt `src/index.js:8` |
| INV-003 | public-export | cjs-export | SAFE | src/index.js:14 | `formatAmount`, function, arity 2, async false, definedAt `src/index.js:4` |
| INV-004 | public-export | cjs-export | SAFE | src/index.js:15 | `VERSION`, exportKind value, arity null, async null, definedAt `src/index.js:15` |
| INV-005 | public-export | cjs-export | SAFE | src/math.js:11 | `add`, function, arity 2, async false, definedAt `src/math.js:3` |
| INV-006 | public-export | cjs-export | SAFE | src/math.js:12 | `round2`, function, arity 1, async false, definedAt `src/math.js:7` |
| INV-007 | entry-point | main | SAFE | package.json:4 | target `src/index.js`, exists true |
| INV-008 | entry-point | exports | SAFE | package.json:6 | name `.`, target `src/index.js`, exists true |
| INV-009 | entry-point | exports | SAFE | package.json:7 | name `./math`, target `src/math.js`, exists true |

Totals: 9 items, all SAFE; verdict `FINDINGS`, `complete` true; `files.total` 2; exit 0.

Must NOT appear:
- any item named `internalHelper` (defined in `src/index.js` but not exported), and no `round2` item at `src/index.js` (it is imported there but not exported from index);
- parameter names, parameter types, function bodies, or JSDoc text (arity is a number only);
- `public-export` items for a `service` kind (the other fixtures).

Edge assertions: `--literals none` keeps export names (they are API identifiers, not data literals); an export whose name is computed (`module.exports[x] = ...`) would be UNPROVEN `computed-property` (not in this fixture; unit test builds it with `makeDir`).
