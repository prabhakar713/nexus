# Validation Test Coverage (`VALIDATION_TEST_COVERAGE.md`)

New suite: [test/isolated-runtime-validation.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/isolated-runtime-validation.test.ts):
- All 6 Node.js runtime image specs (`14, 16, 18, 20, 22, 24`) and `14/16` EOL marking.
- Hardened Docker flags (`--cap-drop=ALL`, `65534:65534`, `no-new-privileges:true`, `--network=none`, `docker.sock` refusal).
- Symlink-escape protection + `redactSecrets()` log sanitization.
- Full 15-stage pipeline orchestration, `migration-regression` vs `same-pass` delta detection, rollback manifest creation, and `timed-out` classification.
