# Feature Parity Matrix

| Capability | NEXUS | OpenRewrite / Moderne | `jscodeshift` | Status |
|---|---|---|---|---|
| JS/TS/JSX/TSX/ESM/CJS Parsing | `ts-morph` + `--type-aware` `TypeChecker` | `JS.*` / `J.*` LST | `recast` syntax-only | Implemented and tested |
| Node 14–24 Compatibility KB | `src/compat/` (`121` entries) | Node 18–26 focus | None | Implemented and tested |
| Framework Codemods | Express 5, Fastify 5 (+ `@fastify/*`), NestJS, Koa, Next.js, Jest | Express 5, Fastify 5, NestJS, Jest | Community scripts | Implemented and tested |
| Dependency & Native ABI | `src/deps/` (graph, N-API vs V8 ABI, OSV, SBOM, banking) | `package.json` & `engines.node` | None | Implemented and tested |
| Infra & Config Migration | `Dockerfile`, K8s, PM2, systemd, Jenkins, GitHub, `.nvmrc` | `engines.node`, `.nvmrc`, GitHub `setup-node` | None | Implemented and tested |
| Selective Rollback & Zero-Egress | `src/enterprise/rollback.ts` + `src/core/write-journal.ts` | `mod git apply` | Manual `git` | Implemented and tested |
