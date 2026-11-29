# Installation & Prerequisites

## System Requirements
- **Node.js:** `>= 22.12.0` (`package.json` `engines.node`) — tested on Node.js `v24.22.3`
- **npm:** `>= 10` (lockfile `package-lock.json` v3)
- **OS:** macOS (`arm64`/`x64`), Linux, Windows 10/11
- **Git:** Required for clean-tree write guards and rollback checks

## Install from Source
```bash
npm ci
npm run build
```

## Install as a CLI / Library Package
```bash
npm install enbd-nexus
```
Package exports (`package.json`):
- `enbd-nexus` / `enbd-nexus/api` → `dist/api/index.js`
- `enbd-nexus/sdk` → `dist/sdk/index.js`
- `enbd-nexus/plugins` → `dist/plugins/manager.js`
- CLI binaries: `nexus`, `enbd-nexus` (`dist/cli/index.js`)

## Air-Gapped / VDI Bundle
```bash
npm run build && npm run bundle
```
See [VDI Guide](../VDI-GUIDE.md).
