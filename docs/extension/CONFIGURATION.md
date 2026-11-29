# Extension Configuration

## Browser Extension Settings (`options.html`)
- **Server URL:** `http://127.0.0.1:4310` (allows `http://127.0.0.1`, `http://localhost`, or `https://*`).
- **Organization Tenant ID (`x-nexus-org`):** Required for `/api/portfolio/*` endpoints.
- **Bearer Token:** Stored in `chrome.storage.session` (cleared on browser restart).
- **Notifications:** Toggle for context-menu lookup notifications.

## VS Code Extension Settings
`nexus.cliPath`, `nexus.nodePath`, `nexus.aiTarget`, `nexus.targetMajor` (`20`/`22`/`24`).
