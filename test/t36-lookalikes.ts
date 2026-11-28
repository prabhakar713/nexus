/**
 * Lookalikes for every config recipe (T36): text that has the right NAME but is not what the recipe edits, or that the recipe must never edit
 * (a digest, a variable, an image of another organisation, a flag after the script name, a dependency called engines).
 * Each must stay byte-identical (REVIEW sites are allowed). A config recipe without at least three entries fails test/t36-config-recipes.test.ts.
 * Integrator: this record is separate from LOOKALIKES in test/recipe-harness.ts (that one is typed by the code recipes); no merge is needed.
 */
export const CONFIG_LOOKALIKES: Record<string, Array<{ name: string; file: string; source: string }>> = {
  'nexus.cfg.container-node-tag': [
    { name: 'nginx image with a numeric tag', file: 'Dockerfile', source: 'FROM nginx:18\n' },
    { name: 'image whose name ends in node', file: 'Dockerfile', source: 'FROM acme/mynode:18\n' },
    { name: 'FROM text inside a RUN continuation line', file: 'Dockerfile', source: 'FROM alpine:3.19\nRUN echo hello \\\n  FROM node:18\n' },
    { name: 'FROM inside a comment and inside echo', file: 'Dockerfile', source: '# FROM node:18\nRUN echo FROM node:18\n' },
    { name: 'a digest-only reference has no version literal', file: 'Dockerfile', source: 'FROM node@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\n' },
    { name: 'an image key that is not node', file: 'docker-compose.yml', source: 'services:\n  db:\n    image: postgres:14\n  cache:\n    image: redis:7-alpine\n' },
    { name: 'a pipeline that only mentions node in a script', file: '.gitlab-ci.yml', source: 'build:\n  image: alpine:3.19\n  script:\n    - echo "image: node:18"\n' },
    { name: 'a stage named node', file: 'Dockerfile', source: 'FROM alpine:3.19 AS node\nFROM scratch\nCOPY --from=node /a /a\n' },
  ],
  'nexus.cfg.engines-node': [
    { name: 'engines.npm only', file: 'package.json', source: '{\n  "engines": { "npm": ">=8" }\n}\n' },
    { name: 'a dependency called engines', file: 'package.json', source: '{\n  "dependencies": { "engines": ">=1" }\n}\n' },
    { name: 'a script called node', file: 'package.json', source: '{\n  "scripts": { "node": "18" }\n}\n' },
    { name: 'engines.node in a nested object', file: 'package.json', source: '{\n  "config": { "engines": { "node": ">=16" } }\n}\n' },
    { name: 'a file that is not package.json', file: 'tsconfig.json', source: '{\n  "engines": { "node": ">=16" }\n}\n' },
  ],
  'nexus.cfg.node-version-file': [
    { name: 'already 24', file: '.nvmrc', source: '24\n' },
    { name: 'the newest alias', file: '.nvmrc', source: 'node\n' },
    { name: 'only a comment', file: '.nvmrc', source: '# 18\n' },
    { name: 'an lts codename that is already 24', file: '.node-version', source: 'lts/krypton\n' },
    { name: 'not a node version file', file: 'VERSION', source: '18\n' },
  ],
  'nexus.cfg.node-flags': [
    { name: 'a dead flag after the script name is a script argument', file: 'package.json', source: '{\n  "scripts": {\n    "start": "node server.js --trace-atomics-wait"\n  }\n}\n' },
    { name: 'a flag with another command', file: 'package.json', source: '{\n  "scripts": {\n    "lint": "eslint --harmony-weak-refs ."\n  }\n}\n' },
    { name: 'a flag in a description', file: 'package.json', source: '{\n  "description": "uses --harmony-weak-refs",\n  "name": "x"\n}\n' },
    { name: 'a flag in a Dockerfile RUN that is not node', file: 'Dockerfile', source: 'FROM node:24\nRUN echo --trace-atomics-wait\n' },
    { name: 'a flag in a Dockerfile comment', file: 'Dockerfile', source: 'FROM node:24\n# CMD node --harmony-weak-refs app.js\nCMD node app.js\n' },
  ],
  'nexus.cfg.github-setup-node': [
    { name: 'another action with node-version', file: '.github/workflows/ci.yml', source: 'jobs:\n  b:\n    steps:\n      - uses: acme/setup-node@v1\n        with:\n          node-version: 18\n' },
    { name: 'a run step that mentions setup-node', file: '.github/workflows/ci.yml', source: 'jobs:\n  b:\n    steps:\n      - run: echo actions/setup-node@v4 node-version 18\n' },
    { name: 'a node-version in env, not in with', file: '.github/workflows/ci.yml', source: 'env:\n  node-version: 18\njobs:\n  b:\n    steps:\n      - uses: actions/checkout@v4\n' },
    { name: 'already 24', file: '.github/workflows/ci.yml', source: 'jobs:\n  b:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n' },
  ],
  'nexus.cfg.exports-folder-mapping': [
    { name: 'a dependency key ending in a slash', file: 'package.json', source: '{\n  "dependencies": { "@scope/": "1.0.0" }\n}\n' },
    { name: 'a pattern already', file: 'package.json', source: '{\n  "exports": { "./features/*": "./src/features/*" }\n}\n' },
    { name: 'a file mapping without a slash', file: 'package.json', source: '{\n  "exports": { "./a": "./src/a.js", ".": "./src/index.js" }\n}\n' },
    { name: 'a folder mapping in a field that is not exports or imports', file: 'package.json', source: '{\n  "typesVersions": { "./x/": "./y/" }\n}\n' },
  ],
  'nexus.cfg.exact-pin-files': [
    { name: 'python line in .tool-versions', file: '.tool-versions', source: 'python 3.11.4\n' },
    { name: 'volta npm pin only', file: 'package.json', source: '{\n  "volta": { "npm": "10.2.0" }\n}\n' },
    { name: 'a nodejs line already at 24', file: '.tool-versions', source: 'nodejs 24.22.3\n' },
    { name: 'a commented nodejs line', file: '.tool-versions', source: '# nodejs 18.19.0\n' },
    { name: 'a key called volta outside the root', file: 'package.json', source: '{\n  "config": { "volta": { "node": "18.19.0" } }\n}\n' },
  ],
  'nexus.cfg.node-flags-hygiene': [
    { name: 'flag in a non-node command', file: 'package.json', source: '{\n  "scripts": {\n    "lint": "eslint --experimental-modules ."\n  }\n}\n' },
    { name: 'flag still needed on 24', file: 'package.json', source: '{\n  "scripts": {\n    "test": "node --experimental-vm-modules jest.js"\n  }\n}\n' },
    { name: 'flag after the script name', file: 'package.json', source: '{\n  "scripts": {\n    "start": "node server.js --experimental-modules"\n  }\n}\n' },
    { name: 'flag name inside a longer flag', file: 'Dockerfile', source: 'FROM node:24\nCMD node --experimental-modules-extra app.js\n' },
  ],
};
