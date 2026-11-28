# nest-service: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. TypeScript with decorators. Decorator identifiers are bound to `@nestjs/common` through `core/binding.ts` (named imports, confidence SAFE). Command: `nexus inventory <dir>`.

Line of a decorator route = line of the `@` token of the method decorator. Path = controller prefix + method path, normalised: leading `/`, single slashes, no trailing slash (except the root `/`).

| id | category | kind | conf | reason | file:line | attrs |
|---|---|---|---|---|---|---|
| INV-001 | http-route | nestjs | SAFE | | src/health.controller.ts:5 | GET `/health`, scope controller, prefix null, **health liveness** |
| INV-002 | http-route | nestjs | SAFE | | src/health.controller.ts:10 | GET `/ready`, controller, **health readiness** |
| INV-003 | http-route | nestjs | SAFE | | src/payments.controller.ts:5 | GET `/payments`, controller, prefix `/payments` |
| INV-004 | http-route | nestjs | SAFE | | src/payments.controller.ts:10 | GET `/payments/:id` |
| INV-005 | http-route | nestjs | SAFE | | src/payments.controller.ts:15 | POST `/payments/:id/capture` |
| INV-006 | http-route | nestjs | SAFE | | src/payments.controller.ts:20 | DELETE `/payments/:id` |
| INV-007 | env-var | process-env | SAFE | | src/main.ts:6 | `PORT`, hasDefault true (`??`) |
| INV-008 | entry-point | main | REVIEW | target-missing | package.json:4 | entryKind main, target `dist/main.js`, exists **false**, sourceHint `src/main.ts` (convention `dist/`->`src/`, `.js`->`.ts`) |
| INV-009 | entry-point | script | REVIEW | script-not-understood | package.json:6 | name `start`, target null (the command is not `node <file>`; the script text is never output) |
| INV-010 | entry-point | script | REVIEW | target-missing | package.json:7 | name `start:prod`, target `dist/main.js`, exists false, sourceHint `src/main.ts` |
| INV-011 | entry-point | nest-bootstrap | SAFE | | src/main.ts:5 | `NestFactory.create` bound to `@nestjs/core` |

Totals: 11 items; SAFE 8, REVIEW 3, UNPROVEN 0; `coverage` resolved 11 / total 11, ratio 1; `files.total` 4; verdict `FINDINGS`, `complete` true; exit 0; with `--fail-on review` exit **1**; `summary.health` = `["INV-001","INV-002"]`.

Entry-point order: by file then line; `package.json` sorts before `src/main.ts`.

Must NOT appear: items for `@Module`, `@Param`, `@Body`, `app.listen`. `app.module.ts` produces no items.
