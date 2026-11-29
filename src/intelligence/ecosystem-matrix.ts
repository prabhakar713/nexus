/**
 * Ecosystem & Framework Compatibility Matrix (Phase 10 Stage D).
 *
 * Covers web frameworks, TypeScript/test/build tools, ORMs, DB/queue clients,
 * and native addons, distinguishing `verified-fact` from `inferred` records.
 */

export type EcosystemCategory =
  | 'framework'
  | 'language'
  | 'test-framework'
  | 'build-tool'
  | 'orm-db'
  | 'messaging'
  | 'native-addon';

export interface EcosystemCompatEntry {
  name: string;
  category: EcosystemCategory;
  minNodeForLatest: number;
  supportedNode24: boolean;
  nativeBinary: boolean;
  provenance: 'verified-fact' | 'inferred';
  recipeId?: string;
  notes: string;
}

export const ECOSYSTEM_COMPAT_MATRIX: EcosystemCompatEntry[] = [
  { name: 'express', category: 'framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', recipeId: 'nexus.express-5', notes: 'Express 5 requires Node >= 18; removes app.del() and req.param().' },
  { name: '@nestjs/core', category: 'framework', minNodeForLatest: 20, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', recipeId: 'nexus.nestjs-upgrade', notes: 'NestJS 11 requires Node >= 20 and updates HttpModule/RxJS usage.' },
  { name: 'fastify', category: 'framework', minNodeForLatest: 20, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', recipeId: 'nexus.fastify-5', notes: 'Fastify 5 requires Node >= 20; updates reply/plugin signatures.' },
  { name: 'koa', category: 'framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'inferred', recipeId: 'nexus.koa-next-upgrade', notes: 'Koa 2/3 middleware & router diagnostics.' },
  { name: '@hapi/hapi', category: 'framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Hapi 21+ supports Node 18-24; manual route/Joi checks recommended.' },
  { name: 'next', category: 'framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: true, provenance: 'verified-fact', recipeId: 'nexus.koa-next-upgrade', notes: 'Next.js App Router & SWC native binary constraints.' },
  { name: 'typescript', category: 'language', minNodeForLatest: 14, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'TypeScript 5.x supports Node 24; check moduleResolution: NodeNext.' },
  { name: 'jest', category: 'test-framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', recipeId: 'nexus.jest-upgrade', notes: 'Jest 29/30 timer/ESM/mock updates.' },
  { name: 'vitest', category: 'test-framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'Vitest 2-5 compatible with Node 18-24.' },
  { name: 'mocha', category: 'test-framework', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Mocha 10/11 supports Node 18-24.' },
  { name: 'eslint', category: 'build-tool', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'ESLint 9+ uses flat config (eslint.config.mjs).' },
  { name: 'webpack', category: 'build-tool', minNodeForLatest: 14, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'Webpack 5 OpenSSL 3 hashFunction check for Node 18+.' },
  { name: 'vite', category: 'build-tool', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'Vite 5/6 requires Node >= 18/20.' },
  { name: 'esbuild', category: 'build-tool', minNodeForLatest: 14, supportedNode24: true, nativeBinary: true, provenance: 'verified-fact', notes: 'Platform-specific native binary.' },
  { name: 'ts-node', category: 'build-tool', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'ESM loader hooks changed in Node 20.6+; prefer tsx or Node 24 type-stripping.' },
  { name: 'tsx', category: 'build-tool', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'tsx 4.x supports Node 18-24.' },
  { name: '@prisma/client', category: 'orm-db', minNodeForLatest: 18, supportedNode24: true, nativeBinary: true, provenance: 'verified-fact', notes: 'Prisma engine binaries require matching OpenSSL 3 target on Linux.' },
  { name: 'mongoose', category: 'orm-db', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Mongoose 8+ requires Node >= 16; TLS/MongoDB driver defaults updated.' },
  { name: 'sequelize', category: 'orm-db', minNodeForLatest: 18, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Sequelize 6/7; verify pg/mysql2 peer versions.' },
  { name: 'knex', category: 'orm-db', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Verify underlying DB driver compatibility.' },
  { name: 'pg', category: 'orm-db', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'verified-fact', notes: 'pg 8.x pure JS works on Node 18-24; pg-native requires C++ rebuild.' },
  { name: 'mysql2', category: 'orm-db', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'mysql2 3.x supports Node 18-24.' },
  { name: 'ioredis', category: 'messaging', minNodeForLatest: 16, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Redis TLS / DNS lookup family behavior on Node 18+.' },
  { name: 'kafkajs', category: 'messaging', minNodeForLatest: 14, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'Verify TLS ciphers & SASL under OpenSSL 3.' },
  { name: 'amqplib', category: 'messaging', minNodeForLatest: 14, supportedNode24: true, nativeBinary: false, provenance: 'inferred', notes: 'RabbitMQ client; verify TLS options on Node 18-24.' },
  { name: 'node-gyp', category: 'native-addon', minNodeForLatest: 18, supportedNode24: true, nativeBinary: true, provenance: 'verified-fact', notes: 'Native C++ addons require V8 ABI rebuild or N-API migration.' },
];

export function queryEcosystemCompat(names: string[]): EcosystemCompatEntry[] {
  const set = new Set(names.map((n) => n.toLowerCase()));
  return ECOSYSTEM_COMPAT_MATRIX.filter((e) => set.has(e.name.toLowerCase()));
}
