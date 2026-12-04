# TypeScript Migration Intelligence

**Modules:** `src/intelligence/ts-module-analyzer.ts`, `src/intelligence/framework-intelligence.ts` (`analyzeTypeScriptConfigDeep`)

## Inspected Configuration & Separation

Inspects `compilerOptions` (`target`, `module`, `moduleResolution`, `lib`, `types`, `typeRoots`, `paths`, `baseUrl`, `rootDir`, `outDir`, `declaration`, `esModuleInterop`, `allowSyntheticDefaultImports`, `strict`, `skipLibCheck`, `incremental`, `references`) and `@types/node`.

Compiler/type findings carry `domain: 'typescript'` and are never conflated with Node.js runtime incompatibilities.
