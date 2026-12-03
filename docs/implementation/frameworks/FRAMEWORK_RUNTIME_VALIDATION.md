# Framework Runtime Validation

**Module:** `src/intelligence/framework-intelligence.ts` (`FrameworkValidationProfile`)

## Technology-Specific Validation Profiles

- **Express:** `server-startup`, `middleware-registration`, `http-route-execution`, `error-handling`, `graceful-shutdown`
- **Fastify:** `server-startup`, `plugin-registration`, `route-execution`, `lifecycle-hooks`, `graceful-shutdown`
- **NestJS:** `app-bootstrap`, `dependency-injection`, `module-init`, `controller-execution`, `graceful-shutdown`
- **TypeScript:** `typecheck`, `build-execution`, `compiled-module-load`, `runtime-startup`

All profiles set `requiresIsolatedEnv: true` and execute only via the isolated validation pipeline.
