# Extension Release Guide

1. Update version in `browser-extension/manifest.json` and `vscode-extension/package.json`.
2. Run `npm run build && npm run typecheck && npx vitest run test/browser-extension.test.ts test/vscode-extension.test.ts`.
3. Package VS Code VSIX with `npm run package:vscode`; zip `browser-extension/` for internal Chrome Web Store / Edge Enterprise distribution only after explicit maintainer approval.
