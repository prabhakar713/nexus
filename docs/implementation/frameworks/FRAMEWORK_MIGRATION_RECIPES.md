# Framework Migration Recipes

**Modules:** `src/recipes/express-5.ts`, `src/recipes/fastify-5.ts`, `src/recipes/nestjs-11.ts`, `src/recipes/koa-next.ts`, `src/recipes/jest-30.ts`

## Opt-In Framework Recipes

All framework recipes (`nexus.express-5`, `nexus.fastify-5`, `nexus.nestjs-upgrade`, `nexus.koa-next-upgrade`, `nexus.jest-upgrade`) use binding-aware `ts-morph` AST checks, preserve comments/formatting, and keep ambiguous patterns as `REVIEW`.
