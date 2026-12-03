# Plugin Manifest Specification

**Schemas:** `PluginManifestSchema` (`src/plugins/manager.ts`), `SdkPluginMetadataSchema` (`src/plugins/sdk.ts`)

## Required Fields

- `id` (`^[a-z0-9][a-z0-9._-]{2,63}$`), `name`, `version` (semver), `description`, `author`, `category`
- `supportedEngineRange` (semver range), `supportedNodeMajors` (`number[]`)
- `capabilities`, `permissions` (`read-fs`, `write-fs`, `ast-transform`, `report`), `entry`

Manifests are validated via `nexus plugins validate <manifestFile>` without executing the entry point.
