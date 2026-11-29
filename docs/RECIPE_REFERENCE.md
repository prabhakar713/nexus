# Migration Recipe Reference

NEXUS ships **25 code recipes**, **8 config recipes**, and **4 composite recipes** (`src/recipes/catalog.ts`), all verified by `test/sandbox.test.ts` for purity (no network, no filesystem writes, no child processes).

Inspect live recipes from the CLI:
```bash
nexus recipes list
nexus recipes search <keyword>
nexus recipes explain <recipeId>
nexus recipes conflicts <recipeIds...>
```

## Selected Code Recipes
- `nexus.util-is-array`, `nexus.util-is-buffer`, `nexus.util-is-typeof`, `nexus.util-is-types`, `nexus.util-extend`
- `nexus.buffer-ctor-literal`, `nexus.slowbuffer`, `nexus.fs-access-constants`, `nexus.fs-truncate-fd`, `nexus.dirent-path`
- `nexus.import-assertions-to-attributes`, `nexus.add-new-to-node-classes`, `nexus.crypto-hash-ctor`, `nexus.rsa-pss-options`
- `nexus.process-mainmodule`, `nexus.process-assert`, `nexus.url-parse`, `nexus.sys-to-util`, `nexus.create-require-from-path`, `nexus.dns-lookup-numeric-family`
- **Frameworks & Tooling:** `nexus.express-5`, `nexus.fastify-5`, `nexus.jest-upgrade`, `nexus.nestjs-upgrade`, `nexus.koa-next-upgrade`
