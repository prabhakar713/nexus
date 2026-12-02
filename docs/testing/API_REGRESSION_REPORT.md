# API Regression & Route Discovery Report

**Test Suite:** `nexus/test/phase3-node24-api-kafka.test.ts` (`228ms` total suite)

## Framework Coverage & Regression Flow

```mermaid
flowchart LR
  S[Express / Fastify / Koa / NestJS Sources] --> A[analyzeDatabaseCloudAndApis]
  A --> D[duplicateRoutes Detection]
  A --> I[Before/After Route Inventory]
  I --> C[compareApiInventories]
```

| Scale Tested | Frameworks Covered | Verified Checks |
|---|---|---|
| `25` routes | Express, Fastify, Koa, NestJS | Full route discovery |
| `100` routes | Express, Fastify, Koa, NestJS | Full route discovery |
| `250` routes | Express, Fastify, Koa, NestJS | Full route discovery |
| `520` (`500+`) routes | Express, Fastify, Koa, NestJS | Full route discovery, duplicate `/api/v1/item-0` detection, regression detection on removed `/api/v1/item-1` |
