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
- **Web Dashboard & Telemetry:** `GET /` (6-tab CSP-locked Web Dashboard), `GET /health`, `GET /health/{live,startup,ready}`, `GET /metrics` (Prometheus), `GET /api/metrics/summary`, `GET /api/events` (SSE), `GET /openapi.json`.
- **Analysis & AI:** `POST /api/detect`, `POST /api/preview`, `POST /api/audit-security`, `POST /api/risk`, `POST /api/policy`, `POST /api/copilot`.
- **Coverage & Intelligence:** `GET /api/coverage`, `POST /api/monitor/check`, `GET /api/plugins`.
- **Distributed Workers & Campaigns:** `POST /api/jobs/enqueue`, `GET /api/workers`, `POST /api/workers/{register,heartbeat,lease,complete,fail}`, `GET|POST /api/campaigns`, `POST /api/campaigns/:id/{pause,resume,cancel,approve}`.
- **Tenant-Isolated Portfolio (`x-nexus-org`):** `GET /api/portfolio/summary`, `GET /api/portfolio/priorities`, `GET|POST /api/portfolio/progress`, `GET /api/portfolio/export?format=csv|json`.
