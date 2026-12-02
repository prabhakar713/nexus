# Core & Extension Compatibility Matrix

| Component | Version | Source |
|---|---|---|
| `enbd-nexus` (local core) | `1.2.0` | `package.json` |
| `enbd-nexus` (published npm) | `1.2.0` | `npm view enbd-nexus` |
| `nexus-migration-vscode` | `1.2.0` | `vscode-extension/package.json` |
| VS Code Marketplace | Not published | Internal `.vsix` distribution |

## Packaging Enforcement

`scripts/package-extension.mjs` now verifies `corePkg.version === extPkg.version` before bundling `dist/` and `data/` into `vscode-extension/bundled/`.

## Core Engine Coverage (18 Engines)

- **CLI-Driven Engines:** `detect`, `diagnose`, `plan`, `preview`, `test-gen`, `run --write`, `validate`, `runtime-verify`, `report --format full-html`, `rollback`, `recommend`, `inventory`, `coverage`.
- **Supported Upgrade Paths:** Node.js `14`, `16`, `18`, `20`, `22 -> 24` (configurable via `nexus.targetMajor`).
