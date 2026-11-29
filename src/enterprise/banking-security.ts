/**
 * Banking & Enterprise Security Hardening Audit (Phase 5).
 *
 * Audits source AST, environment/config files, and banking dependencies for:
 *   - TLS verification bypasses (`rejectUnauthorized: false`, `NODE_TLS_REJECT_UNAUTHORIZED=0`)
 *   - Weak cryptographic algorithms (`md5`, `sha1`, `des`, `rc4`)
 *   - Hardcoded secret/token/password patterns (never exposing raw secret values)
 *   - Auth, RBAC, JWT, session, Vault, Kafka, RabbitMQ, Redis, MongoDB, PostgreSQL integrations
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';
import { buildDependencyGraph } from '../deps/graph.js';
import { evaluateBankingProfile, type BankingProfileReport } from '../deps/banking-profile.js';

export type SecurityFindingCategory =
  | 'tls-bypass'
  | 'weak-crypto'
  | 'hardcoded-secret'
  | 'unsafe-child-process'
  | 'unsafe-eval'
  | 'jwt-auth'
  | 'security-header-or-session'
  | 'banking-integration';

export interface BankingSecurityFinding {
  id: string;
  category: SecurityFindingCategory;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  file: string | null;
  line: number | null;
  message: string;
  requiresSecurityReview: boolean;
}

export interface BankingSecurityAuditReport {
  schema: 1;
  dir: string;
  bankingProfile: BankingProfileReport;
  findings: BankingSecurityFinding[];
  criticalCount: number;
  highCount: number;
  requiresSecurityReview: boolean;
  securityPolicyWeakened: false;
}

const WEAK_CRYPTO_ALGOS = new Set(['md5', 'sha1', 'des', 'des-ede3', 'rc4', 'rc2']);
const SECRET_VAR_PATTERN = /(password|passwd|secret|api_?key|private_?key|jwt_?secret|vault_?token)/i;

export async function auditBankingSecurity(dir: string): Promise<BankingSecurityAuditReport> {
  const absDir = path.resolve(dir);
  const graph = buildDependencyGraph(absDir);
  const bankingProfile = evaluateBankingProfile(graph);

  const findings: BankingSecurityFinding[] = [];
  let seq = 1;
  const add = (
    category: SecurityFindingCategory,
    severity: BankingSecurityFinding['severity'],
    file: string | null,
    line: number | null,
    message: string,
  ) => {
    findings.push({
      id: `SEC-${String(seq++).padStart(3, '0')}`,
      category,
      severity,
      file,
      line,
      message,
      requiresSecurityReview: severity === 'CRITICAL' || severity === 'HIGH',
    });
  };

  for (const hit of bankingProfile.hits) {
    add(
      'banking-integration',
      hit.domain === 'auth' || hit.domain === 'crypto-tls' ? 'HIGH' : 'MEDIUM',
      'package.json',
      null,
      `[${hit.domain}] ${hit.packageName}${hit.version ? `@${hit.version}` : ''}: ${hit.guidance}`,
    );
  }

  // AST scan of source files
  const files = await listSourceFiles(absDir);
  const project = newAnalysisProject();
  for (const rel of files) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const sf = project.createSourceFile('/' + rel.replace(/\\/g, '/'), read.text, { overwrite: true });
    try {
      // 1. rejectUnauthorized: false
      for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
        if (prop.getName() === 'rejectUnauthorized') {
          const init = prop.getInitializer();
          if (init && init.getKind() === SyntaxKind.FalseKeyword) {
            add('tls-bypass', 'CRITICAL', rel, prop.getStartLineNumber(), 'TLS certificate validation disabled (rejectUnauthorized: false).');
          }
        }
      }

      // 2. Weak crypto: crypto.createHash('md5'|'sha1') / createCipheriv('des'|'rc4')
      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        if (Node.isIdentifier(callee) && callee.getText() === 'eval') {
          add('unsafe-eval', 'HIGH', rel, call.getStartLineNumber(), 'Dynamic eval() execution detected; replace with safe static logic.');
          continue;
        }
        if (!Node.isPropertyAccessExpression(callee)) continue;
        const m = callee.getName();
        if (m === 'createHash' || m === 'createCipheriv' || m === 'createCipher') {
          const arg0 = call.getArguments()[0];
          if (arg0 && Node.isStringLiteral(arg0)) {
            const alg = arg0.getLiteralText().toLowerCase();
            if (WEAK_CRYPTO_ALGOS.has(alg)) {
              add('weak-crypto', 'HIGH', rel, call.getStartLineNumber(), `Weak cryptographic algorithm "${alg}" used in ${m}().`);
            }
          }
        } else if (m === 'exec' || m === 'execSync') {
          const arg0 = call.getArguments()[0];
          if (arg0 && !Node.isStringLiteral(arg0)) {
            add('unsafe-child-process', 'HIGH', rel, call.getStartLineNumber(), `Dynamic shell command passed to ${m}(); prefer execFile/spawn with argument arrays.`);
          }
        }
      }

      // 2b. Check new Function(...) and process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0' in source code
      for (const ne of sf.getDescendantsOfKind(SyntaxKind.NewExpression)) {
        if (ne.getExpression().getText() === 'Function') {
          add('unsafe-eval', 'HIGH', rel, ne.getStartLineNumber(), 'Dynamic new Function() execution detected.');
        }
      }
      for (const bin of sf.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
        if (
          bin.getOperatorToken().getText() === '=' &&
          bin.getLeft().getText().endsWith('NODE_TLS_REJECT_UNAUTHORIZED') &&
          /['"]0['"]/.test(bin.getRight().getText())
        ) {
          add('tls-bypass', 'CRITICAL', rel, bin.getStartLineNumber(), 'Source code sets NODE_TLS_REJECT_UNAUTHORIZED = "0", disabling TLS verification.');
        }
      }

      // 3. Hardcoded secret literals assigned to secret-like identifiers (never log the literal value)
      for (const decl of sf.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
        const name = decl.getName();
        if (!SECRET_VAR_PATTERN.test(name)) continue;
        const init = decl.getInitializer();
        if (init && Node.isStringLiteral(init) && init.getLiteralText().length >= 6) {
          add('hardcoded-secret', 'CRITICAL', rel, decl.getStartLineNumber(), `Potential hardcoded secret literal assigned to "${name}" (value redacted).`);
        }
      }
    } finally {
      project.removeSourceFile(sf);
    }
  }

  // Check .env / .env.example if present (never log values)
  for (const envName of ['.env', '.env.local', '.env.production']) {
    const envPath = path.join(absDir, envName);
    if (!existsSync(envPath)) continue;
    try {
      const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (/^\s*NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?/i.test(line)) {
          add('tls-bypass', 'CRITICAL', envName, i + 1, 'NODE_TLS_REJECT_UNAUTHORIZED=0 disables TLS verification.');
        }
      }
    } catch {
      // non-fatal
    }
  }

  const criticalCount = findings.filter((f) => f.severity === 'CRITICAL').length;
  const highCount = findings.filter((f) => f.severity === 'HIGH').length;

  return {
    schema: 1,
    dir: absDir,
    bankingProfile,
    findings,
    criticalCount,
    highCount,
    requiresSecurityReview: criticalCount > 0 || highCount > 0,
    securityPolicyWeakened: false,
  };
}
