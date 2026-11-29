# Extension Development

- **Browser Extension (`browser-extension/`):** Zero-build pure ESM (`manifest.json` MV3, `background.js`, `api-client.js`, `popup.html/js`, `options.html/js`). Edit files and reload in `chrome://extensions`.
- **VS Code Extension (`vscode-extension/`):** Edit `extension.js` / `package.json` and package with `npm run package:vscode`.
- **Automated Tests:**
  ```bash
  npx vitest run test/browser-extension.test.ts test/vscode-extension.test.ts
  ```
