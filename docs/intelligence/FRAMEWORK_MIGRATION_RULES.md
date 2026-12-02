# Framework & TypeScript / Module-System Rules

**Modules:** `src/deps/frameworks.ts`, `src/intelligence/ts-module-analyzer.ts`, `src/intelligence/infra-db-analyzer.ts`

## Supported Frameworks & Tooling
- **Express** (`4 -> 5`): `nexus.express-5` recipe + middleware/router checks.
- **Fastify** (`4 -> 5`): `nexus.fastify-5` recipe + paired `@fastify/*` plugin alignment.
- **NestJS** (`10 -> 11`): `nexus.nestjs-upgrade` recipe + adapter/decorator checks.
- **Koa** (`2 -> 3`): `nexus.koa-next-upgrade` recipe.
- **TypeScript & CJS/ESM** (`analyzeTypeScriptAndModules`): inspects `tsconfig.json` (`module`, `moduleResolution`, `target`) alongside `package.json` (`"type": "module"`, `exports`, `@types/node`) to flag legacy `node`/`node10` resolution (`TS-002` -> `nexus.tsconfig-nodenext`), `package.json` vs `tsconfig` module mismatches (`TS-003`), and outdated `@types/node` (`TS-001`).
