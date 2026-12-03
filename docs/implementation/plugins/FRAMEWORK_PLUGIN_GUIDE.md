# Framework Plugin Guide

**Related Modules:** `src/plugins/extension-host.ts`, `src/intelligence/framework-intelligence.ts`

Framework plugins register `FrameworkAdapter` extensions via `PluginExtensionHost` without duplicating core AST or dependency engines.
