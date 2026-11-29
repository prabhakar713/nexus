# Extension Architecture

- **`browser-extension/api-client.js`:** URL allowlisting, `Bearer` + `x-nexus-org` headers, `AbortController` timeouts, TTL caching keyed by `(serverUrl, orgId, method, path)`, and `401`/`403` diagnostics.
- **`browser-extension/background.js`:** MV3 service worker handling validated runtime messages and explicit user-triggered `contextMenus` lookups.
- **`browser-extension/popup.html` & `options.html`:** Accessible zero-framework UI (`script-src 'self'`).
- **`vscode-extension/extension.js`:** Invokes local `nexus` CLI (`spawnSync`) and bundled offline KB JSONs.
