# NEXUS Pilot Profile Matrix

| Profile | Description | Language / Module | Target Path | Support Tier |
|---|---|---|---|---|
| **Profile A** | Small Express app (`profile-a-express-cjs`) | JS / CommonJS / npm | Node 18 -> 22 | **Supported** |
| **Profile B** | Modern TypeScript ESM Fastify app (`profile-b-ts-esm-fastify`) | TS / ESM / npm | Node 18 -> 24 | **Supported** |
| **Profile C** | Enterprise microservice w/ PG, Kafka, Dockerfile (`profile-c-enterprise-micro`) | JS / CommonJS / Docker | Node 18 -> 24 | **Supported** |
| **Profile D** | Multi-workspace monorepo w/ shared auth pkg (`profile-d-monorepo`) | JS / Workspaces | Node 18 -> 24 | **Supported** |
| **Profile E** | Legacy Node 16 app w/ `util.isError`, `fs.rmdirSync`, `request` (`profile-e-legacy-node16`) | JS / CommonJS | Node 16 -> 24 | **Experimental (Manual Review Required)** |
| **Profile F** | Koa middleware app (`profile-f-koa-diverse`) | JS / CommonJS | Node 18 -> 24 | **Supported** |
| **Unsupported** | Native C++ V8-ABI addons without prebuilds, Python/Java services | N/A | N/A | **Unsupported** |
