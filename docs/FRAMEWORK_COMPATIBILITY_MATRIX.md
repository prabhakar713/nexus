# Framework Compatibility Matrix

Detected automatically by `detectFrameworksAndTooling()` (`src/deps/frameworks.ts` / `nexus frameworks detect <dir>`):

| Framework / Tool | Detection Source | Associated Recipe / Guidance |
|---|---|---|
| **Express (4 → 5)** | `package.json` + imports | `nexus.express-5` (async/router/params guidance) |
| **Fastify (4 → 5)** | `package.json` + `@fastify/*` | `nexus.fastify-5` + paired plugin alignment |
| **NestJS (→ 11)** | `@nestjs/*` manifests + imports | `nexus.nestjs-upgrade` |
| **Koa / Next.js** | `koa`, `next` | `nexus.koa-next-upgrade` |
| **Jest (→ 30)** | `jest` / `@jest/*` | `nexus.jest-upgrade` |
| **TypeScript** | `tsconfig.json` + imports | `--type-aware` `TypeChecker` pass |
| **Docker / CI / Runtime** | `Dockerfile`, `.nvmrc`, GitHub Actions | `bump-runtime` + config recipes |
