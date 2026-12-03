# 11. Extension Architecture (VS Code & Browser)

```mermaid
flowchart LR
  subgraph VSCode["VS Code Extension (vscode-extension/ 1.2.0)"]
    UI["Activity Bar TreeView + Diff/Fix Webviews + Problems/Hover/QuickFix"]
    CMD["Command Layer (extension.js)"]
    ADP["CLI Adapter (lib/cli-runner.js + CancellationToken)"]
    BND["Bundled Core CLI (bundled/dist/cli/index.js)"]
    UI --> CMD --> ADP --> BND
  end

  subgraph Browser["Browser Extension (browser-extension/)"]
    POP["popup.js / options.js / background.js"]
    APIC["api-client.js"]
    POP --> APIC -->|"HTTP + Bearer"| SRV2["nexus serve (127.0.0.1:4310)"]
  end
```
