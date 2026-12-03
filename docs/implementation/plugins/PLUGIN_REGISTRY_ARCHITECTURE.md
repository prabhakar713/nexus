# Plugin Registry Architecture

**Modules:** `src/plugins/registry.ts` (`LocalPluginRegistry`), `src/plugins/manager.ts` (`PluginManager`)

Supports local and internal organization plugin registries, manifest validation, versioned installation into `.nexus/installed-plugins`, and disabled-by-default registration (never auto-executing newly installed plugins).
