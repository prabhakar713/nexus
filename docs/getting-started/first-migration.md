# Your First End-to-End Migration

Follow these steps on a clean git branch (`git checkout -b chore/node24-upgrade`).

1. **Discover & Diagnose:**
   ```bash
   nexus scan ./my-service
   nexus detect ./my-service
   nexus diagnose ./my-service --from 18 --to 24
   ```
2. **Plan Upgrades & Dependencies:**
   ```bash
   nexus plan --project ./my-service
   nexus deps-plan ./my-service --from 18 --to 24
   ```
3. **Preview & Dry-Run:**
   ```bash
   nexus preview ./my-service --from 18 --to 24
   nexus run ./my-service --from 18 --to 24 --type-aware
   ```
4. **Apply `SAFE` Rewrites & Review `REVIEW` Sites:**
   ```bash
   nexus run ./my-service --from 18 --to 24 --type-aware --write
   nexus suggest --project ./my-service
   ```
5. **Validate & Report:**
   ```bash
   nexus validate ./my-service
   nexus report ./my-service --from 18 --to 24 --out /tmp/nexus-report --format full-html
   ```
6. **Rollback if Needed:**
   ```bash
   nexus rollback ./my-service
   ```
