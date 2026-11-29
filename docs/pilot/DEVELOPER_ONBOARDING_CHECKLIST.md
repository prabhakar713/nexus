# Developer Onboarding Checklist

- [ ] Node.js `>= 22.12.0` and `git` installed (`nexus doctor` passes).
- [ ] `enbd-nexus` installed (`npm i -g enbd-nexus` or `npx enbd-nexus`).
- [ ] Target repository has a clean git working tree (`git status`).
- [ ] Read-only baseline scan completed (`nexus scan .` and `nexus detect .`).
- [ ] Dry-run diff reviewed (`nexus preview . --from <old> --to 24`).
- [ ] `SAFE` rewrites applied (`nexus run . --from <old> --to 24 --type-aware --write`).
- [ ] Manual `REVIEW` sites inspected (`nexus suggest --project .`).
- [ ] Project tests & build validated (`npm test`).
- [ ] Offline HTML report generated outside repo (`nexus report . --out /tmp/nexus-report --format full-html`).
