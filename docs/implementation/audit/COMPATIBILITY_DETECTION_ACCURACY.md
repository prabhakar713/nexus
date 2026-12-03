# Compatibility Detection Accuracy

## Detection Layers Used by Nexus

1. **Binding-Aware AST Analysis (`ts-morph`):** Used in `src/detect/`, `src/ast/intelligence.ts`, and `src/recipes/*`. Resolves imports/requires and local variable shadowing.
2. **Configuration & Manifest Scanners:** Parses `package.json`, `.nvmrc`, `.node-version`, Dockerfiles, Compose, K8s, and CI YAML.
3. **Dependency & Lockfile Metadata:** Evaluates `engines.node`, `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, and native addon hints.
4. **Runtime Execution:** Verifies actual behavior in isolated Node.js child processes / containers.

## Accuracy & Limitations

- **True Positives Verified:** `NX-R004` (`SlowBuffer`), `NX-R006` (`process.assert`), `NX-R009` (`util.isArray`), `NX-R010` (`import ... assert`), `NX-R055` (`http.createServer` timeouts).
- **False Positive Avoidance:** Locally shadowed bindings (`const u = { isArray: () => true }`, `class SlowBuffer {}`, `const Buffer = {}`, `const obj = { R_OK: 4 }`) produced `0` edits in `test/e2e-lifecycle-recipes.test.ts`.
- **Known Limitations:** Dynamic property access (`util['isArray']`), runtime-evaluated `eval()`/`Function()`, and third-party packages lacking `engines.node` metadata remain `REVIEW`/`UNPROVEN` or `unknown` and are never marked `SAFE` or `passed`.
