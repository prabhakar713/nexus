# NEXUS Cross-Component Security Report

1. **Auth & RBAC Consistency:** HMAC-SHA256 tokens (`src/control-plane/governance.ts`) enforced across `/api/*`; pure RBAC (`src/control-plane/rbac.ts`) preserves recipe sandbox purity (`test/sandbox.test.ts`).
2. **Multi-Tenant Isolation:** `assertTenantAccess()` + `x-nexus-org` header checks enforce HTTP `403` across organizations.
3. **Plugin & Extension Isolation:** Child-process `sandbox-runner.ts` strips host secrets; MV3 `browser-extension/` uses strict CSP and `chrome.storage.session` tokens with zero content-script scraping.
