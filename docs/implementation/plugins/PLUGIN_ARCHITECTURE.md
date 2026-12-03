# Plugin Architecture

**Core Modules:** `src/plugins/manager.ts`, `src/plugins/sdk.ts`, `src/plugins/extension-host.ts`, `src/plugins/enterprise-runtime.ts`

## Architecture Diagram

```mermaid
flowchart LR
  M["PluginManifestSchema (Zod)"] --> R["EnterprisePluginRuntime"]
  G["EnterprisePluginGovernancePolicy"] --> R
  R --> H["PluginExtensionHost"]
  H --> CR["Custom Rules (executeCustomRules)"]
  H --> RX["Custom Recipes (executePluginRecipe)"]
```

Core Nexus engines remain independent of individual plugins; plugins register extensions strictly through typed SDK and runtime contracts.
