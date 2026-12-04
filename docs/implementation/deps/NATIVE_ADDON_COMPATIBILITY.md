# Native Addon Compatibility (`NATIVE_ADDON_COMPATIBILITY.md`)

- [src/deps/native.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/deps/native.ts) (`classifyNativeModules`) classifies native modules into `napi` (ABI-stable, prebuild verification), `platform-binary` (`os`/`cpu` constraints), and `v8-abi` (`nan` / `node-gyp` C++ addons requiring recompilation or upgrade).
- `EcosystemDependencyReport` surfaces `nativeAddonRisk` per package and elevates `v8-abi` modules to `manual-review-required`.
