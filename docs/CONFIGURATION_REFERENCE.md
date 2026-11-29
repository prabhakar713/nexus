# Configuration Reference

NEXUS validates project configuration strictly with Zod (`ProjectConfigSchema` in `src/enterprise/project-config.ts`). Unknown keys are rejected so policy typos never fail silently.

## Supported Config File Names
Searched in order inside the project root (or passed via `--config <file>`):
1. `.nexusrc.json`
2. `nexus.config.json` / `nexus.config.mjs` / `nexus.config.cjs` / `nexus.config.js`
3. `node-migration.config.json` / `node-migration.config.mjs` / `node-migration.config.cjs` / `node-migration.config.js`

## Example (`nexus.config.mjs`)
```js
export default {
  schema: 1,
  sourceMajor: 18,
  targetMajor: 24,
  strategy: 'recommended', // 'minimal' | 'recommended' | 'comprehensive' | 'security'
  bankingProfile: true,
  typeAware: true,
  include: ['src/**'],
  exclude: ['dist/**', 'coverage/**'],
  qualityGates: {
    blockOnCritical: true,
    blockOnPeerConflicts: true,
  },
};
```
