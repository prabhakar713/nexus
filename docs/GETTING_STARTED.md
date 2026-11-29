# Getting Started with `enbd-nexus`

## Prerequisites
- **Node.js `>= 22.12.0`** (Node 24 LTS recommended for running NEXUS).
- Target services being migrated may start on **Node.js 14–23**.

## Installation
```bash
# Global CLI install
npm install -g enbd-nexus

# Or run without installing globally
npx enbd-nexus --help
```

## 5-Minute First Migration
```bash
# 1. Verify environment
nexus doctor --project ./my-service

# 2. Analyze compatibility & removed APIs (read-only)
nexus analyze ./my-service --from 18 --to 24

# 3. Preview SAFE rewrites (dry run)
nexus migrate ./my-service --from 18 --to 24 --dry-run

# 4. Apply SAFE rewrites (clean git working tree required)
nexus migrate ./my-service --from 18 --to 24 --type-aware --write

# 5. Validate & generate offline report
nexus validate ./my-service
nexus report ./my-service --from 18 --to 24 --out /tmp/nexus-report --format full-html
```
