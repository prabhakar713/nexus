# NEXUS Enterprise Roadmap

## Completed Milestones (This Release)
- Fixed `src/detect/type-aware.ts` rule ID suppression mismatch (`NX-R012` / `NX-R003`).
- Expanded `src/core/lockfile.ts` to 64 MiB and extracted `dependencies`/`peerDependencies` for `pnpm-lock.yaml` and `yarn.lock`.
- Upgraded `src/deps/graph.ts` with monorepo member manifest aggregation, `resolutions`/`pnpm.overrides`, and true iterative DFS.
- Eliminated per-file `ts-morph` `Project` instantiation in `src/intelligence/module-graph.ts` and pre-buffering in single-threaded `detectInDir()`.
- Added `src/intelligence/kafka-analyzer.ts` and `src/intelligence/infra-db-analyzer.ts`, extended `src/inventory/patterns/clients.ts` for Elasticsearch/OpenSearch/AWS SDK, and wired route regression + critical-finding gates into `src/healing/validation-pipeline.ts`.
- Verified Stress Fixtures A–E (`test/stress-enterprise.test.ts`, 5/5 passed).

## Next Horizons
- Key dependency graph nodes by `name@version` for multi-version transitive peer conflict resolution.
- Enable persistent `worker_threads` pool (`parallelAstRunner`) and sharded `FileSystemDetectCache` by default on CLI scans above 50 files.
- Add automated AST codemods for CJS-to-ESM and `aws-sdk` v2-to-v3 migrations.
