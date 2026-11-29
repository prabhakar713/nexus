# Quick Start (5 Minutes)

Run your first read-only Node.js migration assessment and dry-run in under 5 minutes.

## 1. Install
```bash
npm install -g enbd-nexus
# Or run without installing:
npx enbd-nexus --help
```

## 2. Check Environment & Scan
```bash
nexus doctor --project ./my-service
nexus scan ./my-service
nexus detect ./my-service
```
Every command above is **read-only**—zero files are modified.

## 3. Preview & Dry-Run
```bash
nexus preview ./my-service --from 18 --to 24
nexus run ./my-service --from 18 --to 24 --type-aware
```

## 4. Apply SAFE Rewrites & Validate
Ensure your git working tree is clean, then apply deterministic `SAFE` rewrites:
```bash
nexus run ./my-service --from 18 --to 24 --type-aware --write
npm test
```

## 5. Open the 6-Tab Web Dashboard (Optional)
```bash
nexus serve --state-dir .nexus-control-plane
# Open http://127.0.0.1:4310/
```
