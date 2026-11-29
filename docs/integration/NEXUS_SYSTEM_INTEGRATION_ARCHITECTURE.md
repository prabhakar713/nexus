# NEXUS System Integration Architecture

```mermaid
flowchart TB
  CLI["CLI (dist/cli/index.js)"] --> Engine["Core Engine & SDK (src/api/index.ts, src/core/runner.ts)"]
  BrowserExt["MV3 Browser Extension (browser-extension/)"] -->|"HTTP + Bearer + x-nexus-org + X-Nexus-Client-Version"| Server["Control Plane (src/api/server.ts, X-Nexus-Api-Version: 1.0)"]
  Dashboard["Web Dashboard (GET /)"] --> Server
  VSCode["VS Code Extension (vscode-extension/)"] --> CLI
  Server --> Engine
  Server --> Portfolio["Multi-Tenant Portfolio (src/portfolio/)"]
  Server --> ControlPlane["Campaigns, Queue & Workers (src/control-plane/)"]
  Engine --> Intel["Version, Compat Graph & Recipe Factory (src/intelligence/)"]
  Engine --> Plugins["Plugin Host & Isolated Runner (src/plugins/)"]
```
