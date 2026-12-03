# Package Compatibility Engine (`PACKAGE_COMPATIBILITY_ENGINE.md`)

Evaluates each dependency independently across `NODE_MAJORS = [14, 16, 18, 20, 22, 24]`:
- Uses `semver.intersects(enginesNode, "${major}.x")` + `data/dependency-compat.json` (Node 24) + optional `RegistryMetadataProvider`.
- Distinguishes `'verified-compatible'`, `'incompatible'`, and `'unknown'`.
- Missing `engines.node` never produces `'verified-compatible'`; Node 18/20 support never implies Node 22 or 24 support.
- `selectCompatibleTargetVersion()` picks the lowest stable non-deprecated version matching `engines.node` for `targetMajor`, never `latest` blindly.
