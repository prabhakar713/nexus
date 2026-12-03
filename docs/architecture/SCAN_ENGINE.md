# Scan engine

`scanProject` in `src/scanner/index.ts` is read-only. It does not parse application source and it does not emit detect findings.

## 1. Scan lifecycle

```mermaid
flowchart TD
  CLI["CLI scan or a caller of scanProject"] --> PKG["Read root package.json"]
  PKG --> NEST["Read nested package.json for engines.node and type"]
  NEST --> PINS["Read .nvmrc, .node-version, .tool-versions, Dockerfile, compose, Kubernetes globs"]
  PINS --> LOCK["List lockfiles and choose packageManager by precedence"]
  LOCK --> WS["Read workspaces and pnpm-workspace.yaml"]
  WS --> CI["Read GitHub Actions, Jenkinsfile, .gitlab-ci.yml, PM2, systemd"]
  CI --> WARN["Warnings when majors, lockfiles, packageManager, or type disagree"]
  WARN --> REPORT["ScanReport"]
```

## 2. Project discovery

```mermaid
flowchart TD
  ROOT["root package.json"] --> ENG["engines.node only, never engines.npm"]
  ROOT --> TYPE["type module or commonjs, else null"]
  ROOT --> SCRIPTS["script names, unsorted keys sorted"]
  ROOT --> WS["workspaces array, or workspaces.packages"]
  NEST["nested package.json outside node_modules, dist, build, coverage, vendor"] --> ENG2["engines.node"]
  NEST --> TYPE2["type, compared with the root"]
  PNPM["pnpm-workspace.yaml packages"] --> WS
  LOCKS["pnpm-lock.yaml, yarn.lock, package-lock.json, npm-shrinkwrap.json"] --> PM["packageManager is the first real file in that order"]
```

A missing `package.json` is a warning, not a thrown error. Symbolic links are not followed (`followSymbolicLinks: false`) and a symlinked config file is skipped.

`NOT_SCANNED` is always returned: Terraform, CloudFormation, Azure DevOps, Bamboo, TeamCity. The scan does not claim those were checked.

## 3. Filtering

Ignored for manifests: `node_modules`, `.git`, `dist`, `build`, `coverage`, `vendor`.

Dockerfiles and CI files use a smaller ignore (`node_modules`, `.git`) so a Dockerfile under `deploy/` is still read. A line longer than 4096 characters is skipped for Jenkins and Docker pin matching.

Framework names come from the root dependency map only: Express, NestJS, Fastify, Koa, Next.js, Hapi, Jest, Vitest, Mocha, Webpack, esbuild, TypeScript. A transitive dependency is not a framework hit.

## What this phase did not change

Source parsing, rule execution, and finding objects are not produced here. Those are `detectInDir` in `src/detect/index.ts`. See `DETECTION_ENGINE.md`.
