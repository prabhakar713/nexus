# Frequently Asked Questions (FAQ)

**1. Does NEXUS modify my repository by default?**  
No. `analyze`, `detect`, `diagnose`, `plan`, `run`, `migrate`, and `upgrade` are read-only / dry-run by default. Writing requires `--write` (or `--apply --execute`) on a clean git tree.

**2. Does NEXUS upload my source code or query public npm?**  
No. NEXUS is 100% offline / zero-egress. Reports and audit logs record file paths and line numbers only, never source text or secrets.

**3. What if a rewrite breaks something?**  
Every written file is read back and re-parsed; failures roll back the entire run automatically. Persistent SHA-256 rollback manifests (`src/enterprise/rollback.ts`) allow selective or full rollback anytime.

**4. Can I use NEXUS in a VS Code window separate from this repo?**  
Yes. Install `enbd-nexus` globally (`npm i -g enbd-nexus`), bundle the extension (`npm run package:vscode`), or set `nexus.cliPath` / `NEXUS_CLI_PATH`.
