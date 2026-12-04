# Nexus Component Design & Sequence Flows (Part 9 Diagrams 4–8)

> **Design Constraint:** Modular monolith with strict layer boundaries (`Discovery -> Intelligence -> Execution -> Validation -> Reporting`), zero unnecessary microservices, preserving all existing CLI/SDK/Extension contracts.

---

## 1. Component Boundaries

| Module | Responsibility | Preserved Existing Code | Proposed Enhancement |
|---|---|---|---|
| `src/scanner/` | Config, runtime, CI, container, IaC discovery | `scanProject`, `k8sNodePins`, `NATIVE_HINTS` | Add Terraform/Serverless extractors; source-precedence runtime weighting |
| `src/core/files.ts` & `detect-cached.ts` | Parallel traversal & incremental cache | `listSourceFiles`, `FileSystemDetectCache`, `parallelAstRunner` | Key cache by `(fileSha256, ruleSetHash, targetMajor, typeAware)` + syntax pre-filter |
| `src/intelligence/` | Cross-file `ModuleSymbolGraph` & 2-pass facts | `buildModuleSymbolGraph` | Wire `oxc-resolver` for `tsconfig#paths` & `exports` + `unbash` script binaries |
| `src/detect/` | Breaking-change & deprecation rules | 65 `ALL_RULES`, `config-rules.ts`, `type-aware.ts` | 2-pass `ProjectFacts` consumption + declarative rule schema |
| `src/deps/` & `src/leap/` | Lockfiles, transitive graph, compat DB | `readLockfile`, `findWhyPaths`, `buildDependencyGraph`, `analyseLeap` | Full `yarn.lock`/`pnpm-lock.yaml` `engines` resolution + offline packument indexer |
| `src/recipes/` | AST & config transformations | 25 core + 8 config + 17 opt-in recipes, `SiteBuilder` | Formal `preconditions`/`postconditions` + `jsonc-parser` config edits |
| `src/healing/` & `src/runtime/` | Isolated validation & regression checks | `runValidationPipeline`, `verifyRuntimeExecution`, `compareRuntimeBaselines` | Multi-Node Docker/NVM matrix + `--bisect` culprit isolation |
| `src/enterprise/` | Atomic journal & external rollback | `write-journal.ts`, `enterprise/rollback.ts` | Per-recipe rollback tags for selective bisection recovery |

---

## 2. Repository Scanning Sequence Diagram (Part 9 Diagram 4)

```mermaid
sequenceDiagram
  participant Caller as CLI / SDK / Extension
  participant Scanner as scanProject()
  participant Cache as FileSystemDetectCache
  participant Walker as listSourceFiles()
  participant Config as Config & IaC Extractors

  Caller->>Scanner: scan(rootDir, opts)
  Scanner->>Walker: walkFiles(rootDir, ignoreRules)
  Walker-->>Scanner: file list (JS/TS/Config/Lockfiles)
  Scanner->>Config: extract nodeVersions (.nvmrc, Docker, CI, TF, Serverless)
  Config-->>Scanner: DeclaredSource[] + drift warnings
  Scanner->>Cache: lookup(fileSha256, ruleSetHash)
  Cache-->>Scanner: cache hits vs stale files
  Scanner-->>Caller: ScanInventory + candidateFiles
```

---

## 3. Compatibility Detection Sequence Diagram (Part 9 Diagram 5)

```mermaid
sequenceDiagram
  participant Engine as CompatEngine
  participant Lock as readLockfile()
  participant Graph as buildDependencyGraph()
  participant DB as dependency-compat.json
  participant KB as knowledge-base.json

  Engine->>Lock: parse npm / yarn / pnpm lockfile
  Lock-->>Engine: normalized LockPackage[]
  Engine->>Graph: build transitive edges & cycles
  Engine->>DB: lookup(pkg.name, pkg.version, hopRange)
  DB-->>Engine: support verdict + evidenceLevel
  Engine->>KB: query(fromMajor..toMajor, detectRuleIds)
  KB-->>Engine: VersionedFinding[] with confidence & explanations
```

---

## 4. AST Matching Sequence Diagram (Part 9 Diagram 6)

```mermaid
sequenceDiagram
  participant Runner as detectInDirCached()
  participant Filter as SyntaxPreFilter (oxc-parser)
  participant Pass1 as ProjectFacts (Pass 1)
  participant TsMorph as ts-morph + binding.ts (Pass 2)
  participant Types as TypeChecker (--type-aware)

  Runner->>Filter: scanTokensAndImports(file)
  alt Zero candidate Node APIs
    Filter-->>Runner: skip heavy AST
  else Candidate found
    Filter->>Pass1: resolve cross-file aliases / exports
    Pass1->>TsMorph: analyseSourceFile(sf, facts)
    opt --type-aware enabled
      TsMorph->>Types: disambiguate receiver/arg types
    end
    TsMorph-->>Runner: Finding[] (exact line, col, confidence)
  end
```

---

## 5. Migration Recipe Execution Sequence Diagram (Part 9 Diagram 7)

```mermaid
sequenceDiagram
  participant CLI as nexus run / upgrade
  participant Pre as PreconditionChecker
  participant Recipe as Recipe.analyse(sf, ctx)
  participant Apply as applyPlan()
  participant Journal as WriteJournal + Rollback

  CLI->>Pre: check(fromMajor, toMajor, moduleSystem, cleanGit)
  Pre-->>CLI: ok (or refuse NX-E*)
  CLI->>Recipe: collect Site[] (SAFE vs REVIEW)
  Recipe-->>CLI: non-overlapping TextEdit[] + beforeSha256
  CLI->>Apply: verify planSha256 + HEAD + file hashes
  Apply->>Journal: snapshot .bak + beginJournal()
  Apply->>Apply: writeAtomic + verifyReparse + verifyOutsideRanges
  Apply->>Journal: finishJournal()
```

---

## 6. Validation Sequence Diagram (Part 9 Diagram 8)

```mermaid
sequenceDiagram
  participant Pipe as runValidationPipeline()
  participant Env as scriptEnv() / Docker Sandbox
  participant Test as Build & Unit Tests
  participant RT as verifyRuntimeExecution()
  participant Bisect as --bisect (on failure)
  participant RB as executeRollback()

  Pipe->>Env: prepare isolated target Node (14..24)
  Pipe->>Test: run typecheck + build + unit tests
  alt Tests fail & --bisect enabled
    Test->>Bisect: binary-search applied recipes
    Bisect-->>Pipe: minimal culprit recipe/dep
    Pipe->>RB: restore clean snapshot
  else Tests pass
    Pipe->>RT: spawn child + probe.cjs + healthCheck + SIGTERM
    RT-->>Pipe: RuntimeVerificationResult + regression delta
  end
```
