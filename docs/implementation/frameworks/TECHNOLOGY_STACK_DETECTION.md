# Technology Stack Detection

**Module:** `src/intelligence/framework-intelligence.ts` (`detectTechnologyStack`)
**CLI Command:** `nexus tech-stack <projectDir> [--to 24] [--domain <domain>] [--json]`

## Detection Rules

- **Languages:** `'javascript' | 'typescript' | 'mixed'` inferred from source file extensions and `tsconfig.json`.
- **Frameworks:** Express, Fastify, NestJS, Koa, Hapi, Next.js, Nuxt — detected strictly from `package.json` dependencies or framework config files (`nest-cli.json`), never from comments or unrelated identifiers.
- **Build & Dev Tools:** TypeScript, Babel, SWC, esbuild, Vite, Webpack, Rollup, `ts-node`, `tsx`.
- **Testing Tools:** Jest, Vitest, Mocha, AVA, `node:test`.
- **Package Managers:** npm, Yarn, pnpm (from lockfiles and `packageManager`).
