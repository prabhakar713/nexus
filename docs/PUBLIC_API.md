# Public Programmatic API

NEXUS exports a strongly typed ESM programmatic API from `src/api/index.ts` (`dist/api/index.js` with `.d.ts` declarations).

## Usage
```ts
import { createMigrationEngine } from 'nexus/api';

const engine = createMigrationEngine({
  projectPath: './my-service',
  sourceNodeVersion: 18,
  targetNodeVersion: 24,
});

engine.on('stage:start', ({ stage }) => console.log('start', stage));
const analysis = await engine.analyze();
const plan = await engine.plan();
const dryRun = await engine.migrate({ dryRun: true });
```

## Available Methods
- `analyze()` — compatibility findings, dependency graph, and detected frameworks.
- `plan()` — strategy-driven dependency plan, selected recipes, and pre-flight conflicts.
- `migrate({ dryRun, typeAware })` — executes recipes (dry-run by default).
- `diagnose()` — unified autonomous diagnostics report.
- `rollback(manifestPath, opts)` — persistent SHA-256 selective/full rollback.
