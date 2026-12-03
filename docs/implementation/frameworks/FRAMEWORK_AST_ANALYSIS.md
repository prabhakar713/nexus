# Framework AST Analysis

**Module:** `src/intelligence/framework-intelligence.ts` (`analyzeFrameworkAstPatterns`)

## Recognized Patterns

- **Express:** `express.use()`, `express.del()`, `express.listen()` (only in files importing `express`).
- **Fastify:** `fastify.register()`, `fastify.addHook()`, `fastify.listen()` (only in files importing `fastify`).
- **NestJS:** `@Module`, `@Controller`, `@Injectable` decorators (only in files importing `@nestjs/*`).
- **Koa:** `koa.use()` (only in files importing `koa`).
- **Dynamic Imports:** `import(...)` call expressions.
