# Native Addon Validation (`NATIVE_ADDON_VALIDATION.md`)

When `node_modules` is present and `classifyNativeModules()` identifies native addons (`napi`, `v8-abi`, `platform-binary`), `runIsolatedValidationPipeline()` probes `require(<pkg>)` inside the target runtime and records exact failing packages and stderr in `nativeAddonFailures`, triggering a failed `regression-check` stage.
