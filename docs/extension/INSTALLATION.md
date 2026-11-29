# Extension Installation

## Browser Extension (Chrome / Edge MV3)
1. Start the local NEXUS Control-Plane server:
   ```bash
   node dist/cli/index.js serve --port 4310
   ```
2. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `browser-extension/`.
3. Open **Options** (`options.html`) to configure Server URL, `x-nexus-org` tenant ID, and optional Bearer token.

## VS Code Extension
Run `npm run package:vscode` or install `vscode-extension/nexus-migration-vscode-1.0.0.vsix`. See [vscode-extension/README.md](../../vscode-extension/README.md).
