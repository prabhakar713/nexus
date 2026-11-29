# Your First End-to-End Migration

This walkthrough uses a temporary Node.js project so you can test detection, planning, dry-run, write, validation, and rollback safely.

```bash
# 1. Create a sample Node 18 service
mkdir -p /tmp/my-node18-svc && cd /tmp/my-node18-svc
git init -q
npm init -y >/dev/null
printf "const util = require('util');\nmodule.exports = (x) => util.isArray(x);\n" > index.js
git add . && git commit -qm "init"

# 2. Scan & detect compatibility issues (exit 1 when findings exist)
node /path/to/nexus/dist/cli/index.js compat scan . --from 18 --to 24

# 3. Generate a multi-hop upgrade plan
node /path/to/nexus/dist/cli/index.js plan --project . --from 18 --to 24

# 4. Preview changes without modifying disk (dry-run)
node /path/to/nexus/dist/cli/index.js run . --recipe nexus.util-is-array

# 5. Apply SAFE rewrites (requires clean git tree or --force)
node /path/to/nexus/dist/cli/index.js run . --recipe nexus.util-is-array --write

# 6. Verify transformed file works on Node 24
node -e "const fn = require('./index.js'); if (!fn([1,2])) process.exit(1);"
```
If you need to revert, use `git checkout -- .` or `nexus rollback --manifest <journalPath>`.
