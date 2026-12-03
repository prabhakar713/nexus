# Programmatic API Reference

`enbd-nexus` is an ESM-first package with full TypeScript declarations (`dist/api/index.d.ts`).

## Class-Based API (`MigrationEngine`)
```ts
import { MigrationEngine } from 'enbd-nexus';

const engine = new MigrationEngine({
  from: '18',
  to: '24',
  strategy: 'recommended',
  bankingProfile: false,
});

const analysis = await engine.analyze('./my-project');
const plan = await engine.plan('./my-project');
const dryRun = await engine.migrate('./my-project', { dryRun: true, typeAware: true });
const diag = await engine.diagnose('./my-project');
```

## Factory API (`createMigrationEngine`)
```ts
import { createMigrationEngine } from 'enbd-nexus';

const engine = createMigrationEngine({
  projectPath: './my-project',
  sourceNodeVersion: 18,
  targetNodeVersion: 24,
});

engine.on('stage:start', ({ stage }) => console.log(`Starting ${stage}`));
const report = await engine.migrate({ dryRun: true });
```

## Subpath Exports
- `enbd-nexus` / `enbd-nexus/api` — `MigrationEngine`, `createMigrationEngine`, `startNexusServer`
- `enbd-nexus/sdk` — Recipe & extension SDK (`src/sdk/index.ts`)
- `enbd-nexus/plugins` — `PluginManager` (`src/plugins/manager.ts`)

## Control-Plane HTTP API (`nexus serve`)
Start via `nexus serve --state-dir .nexus-control-plane` (or programmatically via `startNexusServer()`).
- **Web Dashboard & Telemetry:** `GET /` (6-tab CSP-locked Web Dashboard), `GET /health`, `GET /health/{live,startup,ready}`, `GET /metrics` (Prometheus), `GET /api/metrics/summary`, `GET /api/events` (SSE), `GET /openapi.json`. When a secret is configured, `/metrics` and `/openapi.json` require the same bearer token as the other read routes. `/health` stays open.
- **Analysis & AI:** `POST /api/detect`, `POST /api/preview`, `POST /api/audit-security`, `POST /api/risk`, `POST /api/policy`, `POST /api/copilot`.
- **Coverage & Intelligence:** `GET /api/coverage`, `POST /api/monitor/check`, `GET /api/plugins`.
- **Distributed Workers & Campaigns:** `POST /api/jobs/enqueue`, `GET /api/workers`, `POST /api/workers/{register,heartbeat,lease,complete,fail}`, `GET|POST /api/campaigns`, `POST /api/campaigns/:id/{pause,resume,cancel,approve}`.
- **Tenant-Isolated Portfolio (`x-nexus-org`):** `GET /api/portfolio/summary`, `GET /api/portfolio/priorities`, `GET|POST /api/portfolio/progress`, `GET /api/portfolio/export?format=csv|json`. `GET|POST /api/intelligence/watchlist` uses the same tenant rule. When the server has an auth secret, the Bearer token must carry `orgId` (`issueAuthToken(..., { orgId })`) and that value must equal `x-nexus-org` (and `body.orgId` on watchlist writes). A token with no `orgId` receives `403`. A header for a different organisation receives `403`. `jti` is present on new tokens. `POST /api/auth/revoke` adds a `jti` to the server revocation list; a revoked token receives `401`. A server started with a state directory stores that list in `revoked-jti.json` and loads it on the next start. With no state directory the list lasts for the process only.
- **Campaign and job paths:** `POST /api/campaigns` requires every repo `path` (or `repoPath`) to sit inside the server allow-list (`allowedRoots`, otherwise the campaign root only). `POST /api/jobs/enqueue` applies the same check to `repoPath`. Paths outside that list receive `403`. Campaign ids and rollback `migrationId` values must match `^[a-zA-Z0-9._-]+$` and must not contain `..`.
