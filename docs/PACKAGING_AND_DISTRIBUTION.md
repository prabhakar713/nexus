# Packaging & Distribution

NEXUS is distributed as an ESM package (`"type": "module"`) built from `src/` into `dist/` via `tsc -p tsconfig.json` (`declaration: true`, `sourceMap: true`).

## Exported Entrypoints
- `.` / `./api` → `dist/api/index.js` (`dist/api/index.d.ts`)
- `./sdk` → `dist/sdk/index.js` (`dist/sdk/index.d.ts`)
- `./plugins` → `dist/plugins/manager.js` (`dist/plugins/manager.d.ts`)
- CLI binary (`nexus`) → `dist/cli/index.js`
