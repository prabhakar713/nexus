# NEXUS Extension Security Review

**Date:** 2026-11-29

1. **Least-Privilege Manifest (`browser-extension/manifest.json`):** Requests only `storage`, `notifications`, and `contextMenus`, with `host_permissions` limited to `http://127.0.0.1/*` and `http://localhost/*`. No `tabs`, `history`, `cookies`, or `<all_urls>` permissions.
2. **Zero Content-Script Scraping:** No automatic content scripts are injected into web pages. Text is sent to `/api/copilot` only on explicit user click or form submission.
3. **Strict CSP:** `extension_pages: "script-src 'self'; object-src 'self'"` — no remote code execution or inline scripts.
4. **Token & Tenant Safety:** Bearer tokens are stored in `chrome.storage.session` (cleared on browser restart) rather than `localStorage` or unencrypted URLs, never logged, and `x-nexus-org` tenant headers scope all `/api/portfolio/*` calls and cache keys.
