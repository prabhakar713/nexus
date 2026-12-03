# Node.js Version Matrix (`NODE_VERSION_MATRIX.md`)

`resolveRuntimeImage()` maps `SUPPORTED_VALIDATION_MAJORS = [14, 16, 18, 20, 22, 24]`:
- Node `14` & `16`: `node:<major>-bullseye-slim` (`eolLegacyTestOnly: true` — strictly for compatibility baseline testing, never production deployment).
- Node `18, 20, 22, 24`: `node:<major>-bookworm-slim`.
