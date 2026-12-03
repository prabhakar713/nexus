# Build Tool Compatibility

**Module:** `src/intelligence/framework-intelligence.ts`

## Build & Loader Findings

Detects `typescript`, `babel`, `swc`, `esbuild`, `vite`, `webpack`, `rollup`, `ts-node`, and `tsx` from `package.json` and config files, emitting `domain: 'build-tool'` advisories (e.g., `BT-TSNODE` for `ts-node` loader checks on Node 24) separate from Node.js runtime findings.
