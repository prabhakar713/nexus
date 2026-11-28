# Plugin Development & Security Model

Implemented in `src/plugins/manager.ts` and exposed via `nexus plugins`.

## Security Controls
- **Manifest Validation:** Every plugin must satisfy `PluginManifestSchema` (`id`, semver `version`, `supportedEngineRange`, `supportedNodeMajors`, `permissions`, `entry`).
- **Allowlist Policy:** Set `pluginAllowlist` in `.nexusrc.json` to block unapproved plugins.
- **Explicit Activation:** Newly registered plugins start `enabled: false` and are never imported or executed during registration.
