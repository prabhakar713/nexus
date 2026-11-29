# NEXUS Version Compatibility Matrix

| Component | Current Version | Compatible With | Enforcement |
|---|---|---|---|
| `enbd-nexus` Core / CLI / SDK | `1.0.0` | Node.js `>= 22.12.0` (`engines.node`) | `resolveVersionTransition()`, `doctor` |
| Control-Plane HTTP API | `1.0` | Clients supporting `X-Nexus-Api-Version: 1.x` | `X-Nexus-Api-Version` header + `/health` `apiVersion` |
| Plugin SDK | `1.0.0` | Plugins with `sdkVersionRange: ^1.0.0` | `checkSdkCompatibility()`, `resolvePluginDependencies()` |
| Browser Extension (MV3) | `1.0.0` | NEXUS API `1.x` | `NexusExtensionApiClient.checkHealth()` |
| VS Code Extension | `1.0.0` | VS Code `^1.85.0`, NEXUS CLI `1.0.0` | `vscode-extension/package.json` |
