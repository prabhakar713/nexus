# NEXUS Integration Roadmap

| Integration | Current Status | Auth / Security Model | Priority |
|---|---|---|---|
| **GitHub (`GitHubPrProvider`, GitHub Actions)** | **Implemented** (`src/control-plane/git-pr.ts`, `cicd.ts`) | `GITHUB_TOKEN` env var, never force-pushes | Active |
| **Node.js Official Release Feed** | **Implemented** (`fetchNodeReleaseCatalogSnapshot()`) | Strict `https://nodejs.org/dist/index.json` allowlist | Active |
| **Jenkins / GitLab CI / Azure DevOps Templates** | **Implemented (Templates)** (`src/enterprise/cicd.ts`) | Offline YAML/Groovy generation | Active |
| **OSV / GitHub Advisory Database Feed** | **Planned** (offline JSON import supported today) | Allowlisted HTTPS + schema validation | P1 |
| **GitLab / Bitbucket / Jira / Slack** | **Not Implemented** | Least-privilege token + explicit user approval | P2–P3 |
