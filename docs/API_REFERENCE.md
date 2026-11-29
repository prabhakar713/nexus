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
- `enbd-nexus` / `enbd-nexus/api` — `MigrationEngine`, `createMigrationEngine`
- `enbd-nexus/sdk` — Recipe & extension SDK (`src/sdk/index.ts`)
- `enbd-nexus/plugins` — `PluginManager` (`src/plugins/manager.ts`)
