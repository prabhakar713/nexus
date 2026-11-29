# Upgrade Guide

## Upgrading `enbd-nexus`
1. Install the latest version:
   ```bash
   npm install -g enbd-nexus@latest
   ```
2. Verify installation health:
   ```bash
   nexus selftest
   nexus doctor
   ```

## Upgrading Services (Node 14–23 → Node 24)
- **Single-hop or multi-hop:** Use `nexus plan --project <dir>` to inspect every intermediate Node major.
- **Safe automation:** Run `nexus migrate <dir> --from <n> --to 24 --type-aware --write` on a clean git branch.
- **Manual review:** Run `nexus suggest --project <dir>` for `REVIEW` sites (`new Buffer`, `url.parse`, `crypto.createCipher`).
- **Verification:** Run `nexus validate <dir>` and `nexus runtime-verify <entryFile>` before merging.
