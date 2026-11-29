/**
 * Enterprise Banking Microservice Compatibility Profile (Prompt 5 Section 12).
 *
 * Flags security-sensitive, financial, database, messaging, and observability
 * integrations so automated upgrades never alter transaction/auth/TLS behavior
 * without domain-owner approval.
 */

import type { DependencyGraphReport } from './graph.js';

export type BankingDomain = 'auth' | 'crypto-tls' | 'database' | 'messaging' | 'observability';

export interface BankingIntegrationHit {
  packageName: string;
  domain: BankingDomain;
  version: string | null;
  requiresDomainApproval: true;
  guidance: string;
}

export interface BankingProfileReport {
  schema: 1;
  enabled: boolean;
  hits: BankingIntegrationHit[];
  domainsDetected: BankingDomain[];
}

const DEFAULT_BANKING_MAP: Array<{ pattern: RegExp; domain: BankingDomain; guidance: string }> = [
  { pattern: /^(jsonwebtoken|jose|passport|passport-jwt|oauth|openid-client|express-jwt|express-session|cookie-session|csurf)$/, domain: 'auth', guidance: 'Verify JWT/OAuth2/RBAC/session signature algorithms and middleware behaviour after upgrade.' },
  { pattern: /^(node-forge|crypto-js|bcryptjs|bcrypt|argon2|helmet|node-vault|@hashicorp\/.*)$/, domain: 'crypto-tls', guidance: 'Verify OpenSSL 3 / TLS cipher defaults, Vault token/lease handling, and key derivation on Node 24.' },
  { pattern: /^(pg|mysql2|mongodb|mongoose|oracledb|typeorm|prisma|@prisma\/client|ioredis|redis)$/, domain: 'database', guidance: 'Verify connection pooling, TLS cert validation, and retry behaviour against target DB.' },
  { pattern: /^(kafkajs|amqplib|rascal|bull|bullmq|@aws-sdk\/client-sqs|rhea)$/, domain: 'messaging', guidance: 'Verify consumer/producer serialization and graceful shutdown drain on target Node.' },
  { pattern: /^(@opentelemetry\/|winston|pino|prom-client|dd-trace|newrelic)$/, domain: 'observability', guidance: 'Verify AsyncLocalStorage context propagation and telemetry hooks on target Node.' },
];

export function evaluateBankingProfile(
  graph: DependencyGraphReport,
  extraPackages: Array<{ name: string; domain: BankingDomain; guidance: string }> = [],
): BankingProfileReport {
  const hits: BankingIntegrationHit[] = [];

  for (const node of Object.values(graph.nodes)) {
    const custom = extraPackages.find((e) => e.name === node.name);
    if (custom) {
      hits.push({
        packageName: node.name,
        domain: custom.domain,
        version: node.installedVersions[0] ?? null,
        requiresDomainApproval: true,
        guidance: custom.guidance,
      });
      continue;
    }

    for (const rule of DEFAULT_BANKING_MAP) {
      if (rule.pattern.test(node.name)) {
        hits.push({
          packageName: node.name,
          domain: rule.domain,
          version: node.installedVersions[0] ?? null,
          requiresDomainApproval: true,
          guidance: rule.guidance,
        });
        break;
      }
    }
  }

  hits.sort((a, b) => a.packageName.localeCompare(b.packageName));
  const domainsDetected = [...new Set(hits.map((h) => h.domain))].sort();
  return {
    schema: 1,
    enabled: true,
    hits,
    domainsDetected,
  };
}
