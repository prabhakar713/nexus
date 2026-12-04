# Plugin Versioning and Compatibility

**Versions:** `NEXUS_VERSION` (`package.json`), `NEXUS_PLUGIN_SDK_VERSION` (`1.0.0`)

`EnterprisePluginRuntime.registerAndActivate()` verifies `semver.satisfies(NEXUS_VERSION, manifest.supportedEngineRange)` before activation, transitioning mismatched plugins to `'Incompatible'` with an actionable error message.
