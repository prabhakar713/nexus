# Repository Compatibility Matrix

**Last Verified:** 2026-11-29 (`Node.js v24.22.3`)

## 1. Supported Node.js Transitions
| Source Major | Target Major | Intermediate Hops Evaluated | Knowledge Base Entries | Automated Recipes |
|---|---|---|---|---|
| Node 14 | Node 24 | 15 → 24 (all majors) | Covered (`data/knowledge-base.json`) | `selectRecipesForTransition(14, 24)` |
| Node 16 | Node 24 | 17 → 24 (all majors) | Covered (`data/knowledge-base.json`) | `selectRecipesForTransition(16, 24)` |
| Node 18 | Node 24 | 19 → 24 (all majors) | Covered (`data/knowledge-base.json`) | `selectRecipesForTransition(18, 24)` |
| Node 20 | Node 24 | 21 → 24 (all majors) | Covered (`data/knowledge-base.json`) | `selectRecipesForTransition(20, 24)` |
| Node 22 | Node 24 | 23 → 24 | Covered (`data/knowledge-base.json`) | `selectRecipesForTransition(22, 24)` |

## 2. Framework & Tooling Matrix
| Framework / Tool | Detection (`src/deps/frameworks.ts`) | Automated / Guided Recipe |
|---|---|---|
| Express.js (4 → 5) | Manifest + Source Imports | `nexus.express-5` (`app.del`, `res.sendfile`, `res.json/send`, `'*'` → `'/*splat'`, `REVIEW` `res.redirect('back')`) |
| Fastify (4 → 5) | Manifest + Source Imports | `nexus.fastify-5` (`listen({ port, host })`, `req.socket`, `REVIEW` `reply.sent`) + paired `@fastify/*` bumps |
| NestJS (10 → 11) | Manifest + Source Imports | `nexus.nestjs-upgrade` (`CacheModule` import rewrite, `NestFactory.create` `REVIEW`) |
| Koa / Next.js | Manifest + Source Imports | `nexus.koa-next-upgrade` (`ctx.throw` arg order, `next/legacy/image` `REVIEW`) |
| Jest (29 → 30) | Manifest + Lockfile | `nexus.jest-upgrade` (`resetModuleRegistry`, `toThrowError`) |
| Config & Infra | `src/scanner/index.ts` | `8` `nexus.cfg.*` recipes (`Dockerfile`, `.nvmrc`, `.node-version`, `.tool-versions`, `engines.node`, GitHub `setup-node`, flags) |
