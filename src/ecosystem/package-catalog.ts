/**
 * Third-Party Package Compatibility Catalog (Phase 6).
 *
 * Tracks enterprise database, messaging, auth, logging, HTTP client, and
 * observability packages with supported Node engines, breaking changes,
 * security notes, and official references.
 */

import type { DependencyGraphReport } from '../deps/graph.js';

export type PackageDomainCategory =
  | 'database'
  | 'messaging'
  | 'auth'
  | 'logging'
  | 'http-client'
  | 'observability';

export interface PackageCatalogEntry {
  packageName: string;
  category: PackageDomainCategory;
  supportedNodeEngines: string;
  compatibleTargetVersions: string;
  frameworkCompatibility: string[];
  deprecated: boolean;
  breakingChanges: string[];
  securityConcerns: string[];
  recommendedMigration: string;
  docsUrl: string;
}

export const PACKAGE_COMPAT_CATALOG: PackageCatalogEntry[] = [
  {
    packageName: 'pg',
    category: 'database',
    supportedNodeEngines: '>=16',
    compatibleTargetVersions: '>=8.11.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs', 'koa'],
    deprecated: false,
    breakingChanges: ['pg-native requires ABI rebuild on Node major bumps'],
    securityConcerns: ['Verify TLS rejectUnauthorized: true and SSL root CA config'],
    recommendedMigration: 'Upgrade pg to >=8.11.0; verify pool idleTimeoutMillis.',
    docsUrl: 'https://node-postgres.com/',
  },
  {
    packageName: 'mysql2',
    category: 'database',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=3.6.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs'],
    deprecated: false,
    breakingChanges: ['mysql2 v3 dropped legacy auth plugins'],
    securityConcerns: ['Ensure SSL/TLS enabled for remote DB connections'],
    recommendedMigration: 'Upgrade mysql2 to >=3.6.0.',
    docsUrl: 'https://sidorares.github.io/node-mysql2/',
  },
  {
    packageName: 'mongodb',
    category: 'database',
    supportedNodeEngines: '>=16.20.1',
    compatibleTargetVersions: '>=6.0.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs'],
    deprecated: false,
    breakingChanges: ['MongoDB Node driver v6 uses native Promise APIs only (callbacks removed)'],
    securityConcerns: ['Verify SCRAM-SHA-256 and TLS cert validation'],
    recommendedMigration: 'Upgrade mongodb to >=6.0.0 and remove callback arguments.',
    docsUrl: 'https://www.mongodb.com/docs/drivers/node/current/',
  },
  {
    packageName: 'mongoose',
    category: 'database',
    supportedNodeEngines: '>=16',
    compatibleTargetVersions: '>=8.0.0',
    frameworkCompatibility: ['express', 'nestjs'],
    deprecated: false,
    breakingChanges: ['Mongoose 7/8 removed callback support on Model queries'],
    securityConcerns: ['Verify strictQuery and sanitizeFilter settings'],
    recommendedMigration: 'Upgrade mongoose to >=8.0.0 and convert callbacks to async/await.',
    docsUrl: 'https://mongoosejs.com/docs/migrating_to_8.html',
  },
  {
    packageName: 'ioredis',
    category: 'database',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=5.3.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs', 'bullmq'],
    deprecated: false,
    breakingChanges: ['ioredis v5 rewritten in TypeScript; verify default export in ESM'],
    securityConcerns: ['Enable TLS & ACL auth in production'],
    recommendedMigration: 'Upgrade ioredis to >=5.3.0.',
    docsUrl: 'https://github.com/redis/ioredis',
  },
  {
    packageName: 'kafkajs',
    category: 'messaging',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=2.2.4',
    frameworkCompatibility: ['express', 'fastify', 'nestjs'],
    deprecated: false,
    breakingChanges: ['Verify Partitioners.LegacyPartitioner vs DefaultPartitioner'],
    securityConcerns: ['Verify SASL/SSL certificate chain on OpenSSL 3'],
    recommendedMigration: 'Use kafkajs >=2.2.4 or evaluate @confluentinc/kafka-javascript.',
    docsUrl: 'https://kafka.js.org/',
  },
  {
    packageName: 'amqplib',
    category: 'messaging',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=0.10.3',
    frameworkCompatibility: ['express', 'fastify', 'nestjs'],
    deprecated: false,
    breakingChanges: ['Verify heartbeat and graceful channel close on SIGTERM'],
    securityConcerns: ['Use amqps:// with CA verification'],
    recommendedMigration: 'Upgrade amqplib to >=0.10.3.',
    docsUrl: 'https://amqp-node.github.io/amqplib/',
  },
  {
    packageName: 'jsonwebtoken',
    category: 'auth',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=9.0.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs', 'koa'],
    deprecated: false,
    breakingChanges: ['jsonwebtoken v9 enforces stricter RSA/HMAC key length checks on OpenSSL 3'],
    securityConcerns: ['Explicitly specify algorithms[] in jwt.verify()'],
    recommendedMigration: 'Upgrade jsonwebtoken to >=9.0.0 and verify key sizes >= 2048 bits.',
    docsUrl: 'https://github.com/auth0/node-jsonwebtoken',
  },
  {
    packageName: 'winston',
    category: 'logging',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=3.11.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs'],
    deprecated: false,
    breakingChanges: ['Verify custom transport stream flush on exit'],
    securityConcerns: ['Ensure PII/token redaction formatters are preserved'],
    recommendedMigration: 'Upgrade winston to >=3.11.0.',
    docsUrl: 'https://github.com/winstonjs/winston',
  },
  {
    packageName: 'pino',
    category: 'logging',
    supportedNodeEngines: '>=16',
    compatibleTargetVersions: '>=9.0.0',
    frameworkCompatibility: ['fastify', 'express', 'nestjs'],
    deprecated: false,
    breakingChanges: ['Pino v9 worker transports require Node >= 18'],
    securityConcerns: ['Configure pino redact paths for authorization/cookie headers'],
    recommendedMigration: 'Upgrade pino to >=9.0.0.',
    docsUrl: 'https://getpino.io/',
  },
  {
    packageName: 'axios',
    category: 'http-client',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=1.7.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs', 'next'],
    deprecated: false,
    breakingChanges: ['Axios 1.x ESM/CJS exports and AxiosHeaders API'],
    securityConcerns: ['Upgrade past 1.6+ for SSRF/CSRF security fixes'],
    recommendedMigration: 'Upgrade axios to >=1.7.0 or consider native undici/fetch.',
    docsUrl: 'https://axios-http.com/',
  },
  {
    packageName: 'request',
    category: 'http-client',
    supportedNodeEngines: 'EOL',
    compatibleTargetVersions: 'none',
    frameworkCompatibility: [],
    deprecated: true,
    breakingChanges: ['Package is deprecated and unmaintained since 2020'],
    securityConcerns: ['Known unpatched transitive vulnerabilities'],
    recommendedMigration: 'Replace request with native fetch() (Node 18+/24) or undici.',
    docsUrl: 'https://github.com/request/request/issues/3142',
  },
  {
    packageName: '@opentelemetry/api',
    category: 'observability',
    supportedNodeEngines: '>=14',
    compatibleTargetVersions: '>=1.8.0',
    frameworkCompatibility: ['express', 'fastify', 'nestjs', 'koa'],
    deprecated: false,
    breakingChanges: ['Verify AsyncLocalStorage context propagation on Node 22/24'],
    securityConcerns: ['Ensure span attributes redact auth headers'],
    recommendedMigration: 'Align @opentelemetry/api and @opentelemetry/sdk-node versions.',
    docsUrl: 'https://opentelemetry.io/docs/languages/js/',
  },
];

export interface MatchedPackageCatalogHit {
  entry: PackageCatalogEntry;
  installedVersion: string | null;
}

export function lookupPackageCatalog(graph: DependencyGraphReport): MatchedPackageCatalogHit[] {
  const hits: MatchedPackageCatalogHit[] = [];
  for (const entry of PACKAGE_COMPAT_CATALOG) {
    const node = graph.nodes[entry.packageName];
    if (!node) continue;
    hits.push({
      entry,
      installedVersion: node.installedVersions[0] ?? node.declaredRange ?? null,
    });
  }
  return hits;
}
