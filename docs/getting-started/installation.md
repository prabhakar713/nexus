# Installation & Prerequisites

## Prerequisites
- **Node.js:** `>= 22.12.0` to run the NEXUS CLI (`v24.22.1` verified). Target projects being migrated may target Node 14–24.
- **Git:** Required for clean-tree safety checks before `--write`.
- **npm:** `>= 10.x`.

## Global / npx Installation
```bash
npm install -g enbd-nexus
nexus --version
# Or: npx enbd-nexus doctor
```

## Local Development Installation (From Source)
```bash
git clone https://github.com/prabhakar713/nexus.git
cd nexus
npm ci
npm run build
node dist/cli/index.js doctor
```

## Upgrade & Uninstall
```bash
npm update -g enbd-nexus
npm uninstall -g enbd-nexus
```
