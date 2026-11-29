# NEXUS API Contract Audit

- **API Versioning:** `src/api/server.ts` emits `X-Nexus-Api-Version: 1.0` on all JSON responses and `apiVersion: '1.0'` on `/health`. `browser-extension/api-client.js` sends `X-Nexus-Client-Version: 1.0.0` and enforces `SUPPORTED_API_MAJOR = '1'`.
- **Auth & Tenant Headers:** `Authorization: Bearer <hmac-token>` + `x-nexus-org: <orgId>` enforced server-side (`401`/`403`).
- **OpenAPI Spec:** `GET /openapi.json` lists `/health`, `/api/detect`, `/api/preview`, `/api/audit-security`, `/api/risk`, `/api/policy`, `/api/copilot`, `/api/coverage`, `/api/monitor/check`, `/api/campaigns`, `/api/workers`, `/api/plugins`, `/api/portfolio/summary`, `/api/portfolio/priorities`, and `/api/portfolio/export`.
