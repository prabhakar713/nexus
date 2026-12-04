# Plugin SDK Design

**SDK Version:** `NEXUS_PLUGIN_SDK_VERSION` (`1.0.0` in `src/plugins/sdk.ts`)
**Exports:** `src/sdk/index.ts`, `package.json` (`./plugins`, `./sdk`)

Exposes typed interfaces for `EnterprisePluginRuntime`, `CustomCompatRule`, `CustomCompatFinding`, `defineRecipe`, `PluginManager`, and `PluginExtensionHost` without exposing unrestricted host filesystem or shell primitives.
