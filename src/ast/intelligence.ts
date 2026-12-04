/**
 * Next-Generation AST Intelligence & Code-Level Compatibility Engine (Task 4).
 *
 * Built on TypeScript Compiler API (`ts-morph`) + `src/core/binding.ts`:
 *  - Supports JS, TS, JSX, TSX, CJS, ESM, dynamic imports, top-level await
 *  - Resolves aliased/destructured imports (`const { Buffer: NodeBuffer } = require('node:buffer')`)
 *  - Filters false positives (comments, strings, shadowed locals, user-defined functions, `if (false)`)
 *  - Fast `ts.preProcessFile` pre-filter + SHA-256 content-hash cache for large monorepos
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import { Node, SyntaxKind, ts, type SourceFile } from 'ts-morph';
import { declarationsOf, norm, resolveExpression, staticString } from '../core/binding.js';
import type { Confidence } from '../core/confidence.js';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';
import { readConfigText } from '../core/config-read.js';

export interface AstRule {
  ruleId: string;
  name: string;
  sourceMajor: number;
  targetMajor: number;
  status: 'deprecated' | 'removed' | 'changed' | 'interop-risk';
  explanation: string;
  evidence: string;
  recommendedFix: string;
  documentationUrl: string;
  match: (sf: SourceFile, ctx: AstFileContext) => AstRawHit[];
}

export interface AstFileContext {
  relFile: string;
  packageModuleType: 'module' | 'commonjs' | null;
  isTestOrMock: boolean;
}

export interface AstRawHit {
  node: Node;
  resolvedApiIdentity: string;
  importSource: string;
  confidence: Confidence;
  reason: string;
}

export interface AstFindingV2 {
  ruleId: string;
  file: string;
  line: number;
  column: number;
  snippet: string;
  astNodeType: string;
  resolvedApiIdentity: string;
  importSource: string;
  affectedNodeVersion: number;
  targetNodeVersion: number;
  status: AstRule['status'];
  explanation: string;
  compatibilityEvidence: string;
  recommendedFix: string;
  confidence: Confidence;
  documentationUrl: string;
  isTestOrMock: boolean;
}

export interface AstAnalysisResult {
  filesScanned: number;
  filesParsedWithAst: number;
  filesSkippedByPreFilter: number;
  cacheHits: number;
  syntaxErrors: Array<{ file: string; line: number; message: string }>;
  findings: AstFindingV2[];
  durationMs: number;
}

export class AstRuleRegistry {
  private readonly rules = new Map<string, AstRule>();

  register(rule: AstRule): void {
    this.rules.set(rule.ruleId, rule);
  }

  list(): AstRule[] {
    return [...this.rules.values()];
  }

  get(ruleId: string): AstRule | undefined {
    return this.rules.get(ruleId);
  }
}

const TEST_OR_MOCK_RE = /(?:^|\/)(?:test|tests|__tests__|__mocks__|fixtures?)\/|(?:\.test|\.spec)\.[cm]?[jt]sx?$/i;

function isInsideUnreachableIfFalse(n: Node): boolean {
  let cur: Node | undefined = n.getParent();
  while (cur) {
    if (Node.isIfStatement(cur)) {
      const expr = cur.getExpression();
      const isFalseLiteral = expr.getKind() === SyntaxKind.FalseKeyword || (Node.isNumericLiteral(expr) && expr.getLiteralValue() === 0);
      if (isFalseLiteral) {
        const thenStmt = cur.getThenStatement();
        if (n.getStart() >= thenStmt.getStart() && n.getEnd() <= thenStmt.getEnd()) return true;
      }
    }
    cur = cur.getParent();
  }
  return false;
}

function isModuleEsmFile(relFile: string, pkgType: 'module' | 'commonjs' | null): boolean {
  if (relFile.endsWith('.mjs') || relFile.endsWith('.mts')) return true;
  if (relFile.endsWith('.cjs') || relFile.endsWith('.cts')) return false;
  return pkgType === 'module';
}

const CANDIDATE_TOKENS = /\b(?:Buffer|require|__dirname|__filename|createCipher|createDecipher|rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|child_process|execSync|spawn|exec|tls|crypto|stream|fs|util|url|buffer)\b/;

export function hasCandidateAstTokens(text: string): boolean {
  if (CANDIDATE_TOKENS.test(text)) return true;
  const pre = ts.preProcessFile(text, true, true);
  return pre.importedFiles.some((imp) => imp.fileName.startsWith('node:') || /^(buffer|crypto|child_process|tls|fs|util|url|stream|module)$/.test(imp.fileName));
}

export function createDefaultAstRegistry(): AstRuleRegistry {
  const reg = new AstRuleRegistry();

  // 1. Aliased, destructured, or global Buffer() / new Buffer() constructor (DEP0005)
  reg.register({
    ruleId: 'NX-AST-BUFFER-CTOR',
    name: 'Deprecated Buffer() / new Buffer() constructor (including aliased/destructured bindings)',
    sourceMajor: 10,
    targetMajor: 14,
    status: 'deprecated',
    explanation: 'Calling Buffer() or new Buffer() (including aliased/destructured imports from node:buffer) is deprecated (DEP0005) due to security and uninitialized memory risks.',
    evidence: 'https://nodejs.org/api/deprecations.html#DEP0005',
    recommendedFix: 'Replace with Buffer.from(), Buffer.alloc(), or Buffer.allocUnsafe().',
    documentationUrl: 'https://nodejs.org/api/deprecations.html#DEP0005',
    match: (sf) => {
      const hits: AstRawHit[] = [];
      sf.forEachDescendant((n) => {
        if (!Node.isCallExpression(n) && !Node.isNewExpression(n)) return;
        if (isInsideUnreachableIfFalse(n)) return;
        const callee = n.getExpression();
        if (Node.isIdentifier(callee)) {
          const res = resolveExpression(callee);
          if (res.kind === 'module' && res.ref.module === 'buffer' && res.ref.imported === 'Buffer') {
            hits.push({
              node: n,
              resolvedApiIdentity: 'node:buffer#Buffer',
              importSource: `node:buffer (${res.ref.how})`,
              confidence: res.ref.confidence,
              reason: `Bound via ${res.ref.how}`,
            });
          } else if (res.kind === 'global' && res.name === 'Buffer' && declarationsOf(callee).length === 0) {
            hits.push({
              node: n,
              resolvedApiIdentity: 'global.Buffer',
              importSource: 'global',
              confidence: 'SAFE',
              reason: 'Unshadowed global Buffer',
            });
          }
        } else if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'Buffer') {
          const res = resolveExpression(callee.getExpression());
          if (res.kind === 'module' && res.ref.module === 'buffer' && res.ref.imported === null) {
            hits.push({
              node: n,
              resolvedApiIdentity: 'node:buffer#Buffer',
              importSource: `node:buffer (${res.ref.how})`,
              confidence: res.ref.confidence,
              reason: `Member access on node:buffer namespace`,
            });
          }
        }
      });
      return hits;
    },
  });

  // 2. CommonJS globals/require inside ESM context
  reg.register({
    ruleId: 'NX-AST-CJS-IN-ESM',
    name: 'CommonJS require / __dirname / __filename / module.exports used in ES module',
    sourceMajor: 14,
    targetMajor: 20,
    status: 'interop-risk',
    explanation: 'CommonJS bindings (require, __dirname, __filename, module.exports) are not defined in ES modules unless bridged via import.meta.url / createRequire.',
    evidence: 'https://nodejs.org/api/esm.html#no-require-exports-or-moduleexports',
    recommendedFix: 'Use ESM import/export, import.meta.dirname / import.meta.filename (Node 20.11+), or module.createRequire(import.meta.url).',
    documentationUrl: 'https://nodejs.org/api/esm.html#no-require-exports-or-moduleexports',
    match: (sf, ctx) => {
      if (!isModuleEsmFile(ctx.relFile, ctx.packageModuleType)) return [];
      const hits: AstRawHit[] = [];
      sf.forEachDescendant((n) => {
        if (!Node.isIdentifier(n)) return;
        const name = n.getText();
        if (name !== 'require' && name !== '__dirname' && name !== '__filename') return;
        const p = n.getParent();
        if (Node.isPropertyAccessExpression(p) && p.getNameNode() === n) return;
        if (Node.isPropertyAssignment(p) && p.getNameNode() === n) return;
        if (declarationsOf(n).length > 0) return; // Locally declared / created via createRequire
        if (isInsideUnreachableIfFalse(n)) return;
        hits.push({
          node: n,
          resolvedApiIdentity: `cjs-global.${name}`,
          importSource: 'commonjs-global',
          confidence: 'SAFE',
          reason: `Unbound CJS global ${name} in ESM file`,
        });
      });
      return hits;
    },
  });

  // 3. child_process shell: true with args (DEP0190 in Node 22/24)
  reg.register({
    ruleId: 'NX-AST-CHILD-PROCESS-SHELL',
    name: 'child_process spawn/execFile with { shell: true } and args array (DEP0190)',
    sourceMajor: 22,
    targetMajor: 24,
    status: 'deprecated',
    explanation: 'Passing arguments array to child_process.spawn/execFile with { shell: true } emits DEP0190 in Node 22/24 due to shell injection risks.',
    evidence: 'https://nodejs.org/api/deprecations.html#DEP0190',
    recommendedFix: 'Remove shell: true when passing args array, or pass a single command string explicitly.',
    documentationUrl: 'https://nodejs.org/api/deprecations.html#DEP0190',
    match: (sf) => {
      const hits: AstRawHit[] = [];
      sf.forEachDescendant((n) => {
        if (!Node.isCallExpression(n) || isInsideUnreachableIfFalse(n)) return;
        const callee = n.getExpression();
        let methodName: string | null = null;
        let resolvedMod: { module: string; confidence: Confidence; how: string } | null = null;
        if (Node.isPropertyAccessExpression(callee) && (callee.getName() === 'spawn' || callee.getName() === 'spawnSync' || callee.getName() === 'execFile' || callee.getName() === 'execFileSync')) {
          const res = resolveExpression(callee.getExpression());
          if (res.kind === 'module' && norm(res.ref.module) === 'child_process' && res.ref.imported === null) {
            methodName = callee.getName();
            resolvedMod = res.ref;
          }
        } else if (Node.isIdentifier(callee)) {
          const res = resolveExpression(callee);
          if (res.kind === 'module' && norm(res.ref.module) === 'child_process' && (res.ref.imported === 'spawn' || res.ref.imported === 'spawnSync' || res.ref.imported === 'execFile' || res.ref.imported === 'execFileSync')) {
            methodName = res.ref.imported;
            resolvedMod = res.ref;
          }
        }
        if (!methodName || !resolvedMod) return;
        const args = n.getArguments();
        if (args.length < 3 || !Node.isArrayLiteralExpression(args[1])) return;
        const opts = args[2];
        if (Node.isObjectLiteralExpression(opts)) {
          const shellProp = opts.getProperty('shell');
          if (shellProp && Node.isPropertyAssignment(shellProp) && shellProp.getInitializer()?.getKind() === SyntaxKind.TrueKeyword) {
            hits.push({
              node: n,
              resolvedApiIdentity: `node:child_process#${methodName}`,
              importSource: `node:child_process (${resolvedMod.how})`,
              confidence: resolvedMod.confidence,
              reason: 'Array arguments paired with { shell: true }',
            });
          }
        }
      });
      return hits;
    },
  });

  // 4. Legacy OpenSSL 3 / TLS unsafe pattern: rejectUnauthorized: false or weak ciphers in createCipheriv
  reg.register({
    ruleId: 'NX-AST-CRYPTO-WEAK-CIPHER',
    name: 'Legacy OpenSSL 3 cipher algorithm (des/rc4/bf-cbc/md4)',
    sourceMajor: 17,
    targetMajor: 18,
    status: 'removed',
    explanation: 'OpenSSL 3 (default in Node 17/18+) moves legacy algorithms (bf-cbc, rc4, des-ede3, md4) to the legacy provider, throwing ERR_OSSL_EVP_UNSUPPORTED.',
    evidence: 'https://nodejs.org/en/blog/release/v18.0.0#openssl-3',
    recommendedFix: 'Migrate cipher/hash algorithm to AES-GCM / SHA-256 (e.g. aes-256-gcm, sha256).',
    documentationUrl: 'https://nodejs.org/api/crypto.html',
    match: (sf) => {
      const hits: AstRawHit[] = [];
      const WEAK = /^(?:bf|bf-cbc|rc4|rc4-40|des|des-cbc|des-ede3|md4)$/i;
      sf.forEachDescendant((n) => {
        if (!Node.isCallExpression(n) || isInsideUnreachableIfFalse(n)) return;
        const callee = n.getExpression();
        let fnName: string | null = null;
        let confidence: Confidence = 'SAFE';
        let how = 'call';
        if (Node.isPropertyAccessExpression(callee) && (callee.getName() === 'createCipheriv' || callee.getName() === 'createHash')) {
          const res = resolveExpression(callee.getExpression());
          if (res.kind === 'module' && norm(res.ref.module) === 'crypto' && res.ref.imported === null) {
            fnName = callee.getName();
            confidence = res.ref.confidence;
            how = res.ref.how;
          }
        } else if (Node.isIdentifier(callee)) {
          const res = resolveExpression(callee);
          if (res.kind === 'module' && norm(res.ref.module) === 'crypto' && (res.ref.imported === 'createCipheriv' || res.ref.imported === 'createHash')) {
            fnName = res.ref.imported;
            confidence = res.ref.confidence;
            how = res.ref.how;
          }
        }
        if (!fnName) return;
        const alg = staticString(n.getArguments()[0]);
        if (alg && WEAK.test(alg)) {
          hits.push({
            node: n,
            resolvedApiIdentity: `node:crypto#${fnName}(${alg})`,
            importSource: `node:crypto (${how})`,
            confidence,
            reason: `Legacy OpenSSL algorithm "${alg}"`,
          });
        }
      });
      return hits;
    },
  });

  return reg;
}

export const DEFAULT_AST_REGISTRY = createDefaultAstRegistry();

const AST_CACHE = new Map<string, { findings: Omit<AstFindingV2, 'file'>[]; syntaxErrors: Array<{ line: number; message: string }> }>();

export interface AstProjectOptions {
  targetMajor?: number;
  excludeGlobs?: string[];
  signal?: AbortSignal;
  registry?: AstRuleRegistry;
  useCache?: boolean;
  usePreFilter?: boolean;
}

export async function analyzeAstProject(projectDir: string, opts: AstProjectOptions = {}): Promise<AstAnalysisResult> {
  const started = performance.now();
  const absDir = path.resolve(projectDir);
  if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');

  const registry = opts.registry ?? DEFAULT_AST_REGISTRY;
  const rules = registry.list();
  const targetMajor = opts.targetMajor ?? 24;
  const useCache = opts.useCache ?? true;
  const usePreFilter = opts.usePreFilter ?? true;

  let pkgType: 'module' | 'commonjs' | null = null;
  const pkgRead = readConfigText(path.join(absDir, 'package.json'));
  if (pkgRead.status === 'ok') {
    try {
      const parsed = JSON.parse(pkgRead.text) as { type?: unknown };
      if (parsed.type === 'module' || parsed.type === 'commonjs') pkgType = parsed.type;
    } catch { /* ignore */ }
  }

  const allFiles = await listSourceFiles(absDir);
  const files = opts.excludeGlobs && opts.excludeGlobs.length > 0
    ? allFiles.filter((f) => !opts.excludeGlobs!.some((g) => f.includes(g.replace(/^\*\*\/|\/\*\*$/g, ''))))
    : allFiles;
  const project = newAnalysisProject();
  const ruleKey = rules.map((r) => r.ruleId).join(',');

  let filesParsedWithAst = 0;
  let filesSkippedByPreFilter = 0;
  let cacheHits = 0;
  const syntaxErrors: Array<{ file: string; line: number; message: string }> = [];
  const findings: AstFindingV2[] = [];

  for (const rel of files) {
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');
    const abs = path.join(absDir, rel);
    const read = readSourceFile(abs);
    if (read.status !== 'ok') continue;

    if (usePreFilter && !hasCandidateAstTokens(read.text)) {
      filesSkippedByPreFilter++;
      continue;
    }

    const hash = createHash('sha256').update(`${rel}|${pkgType ?? ''}|${targetMajor}|${ruleKey}|${read.text}`).digest('hex');
    const cached = useCache ? AST_CACHE.get(hash) : undefined;
    if (cached) {
      cacheHits++;
      for (const err of cached.syntaxErrors) syntaxErrors.push({ file: rel, ...err });
      for (const f of cached.findings) findings.push({ file: rel, ...f });
      continue;
    }

    filesParsedWithAst++;
    const sf = project.createSourceFile(abs, read.text, { overwrite: true });
    const fileSyntaxErrors: Array<{ line: number; message: string }> = [];
    for (const diag of sf.getPreEmitDiagnostics()) {
      if (diag.getCategory() === ts.DiagnosticCategory.Error && diag.getCode() >= 1000 && diag.getCode() < 2000) {
        const start = diag.getStart() ?? 0;
        const pos = sf.getLineAndColumnAtPos(start);
        const rawMsg = diag.getMessageText();
        const msgText = typeof rawMsg === 'string' ? rawMsg : rawMsg.getMessageText();
        fileSyntaxErrors.push({ line: pos.line, message: msgText });
      }
    }

    const ctx: AstFileContext = {
      relFile: rel,
      packageModuleType: pkgType,
      isTestOrMock: TEST_OR_MOCK_RE.test(rel),
    };

    const fileFindings: Omit<AstFindingV2, 'file'>[] = [];
    for (const rule of rules) {
      if (rule.targetMajor > targetMajor) continue;
      for (const hit of rule.match(sf, ctx)) {
        const pos = sf.getLineAndColumnAtPos(hit.node.getStart());
        const snippet = hit.node.getText().split(/\r?\n/)[0]!.slice(0, 140);
        fileFindings.push({
          ruleId: rule.ruleId,
          line: pos.line,
          column: pos.column,
          snippet,
          astNodeType: hit.node.getKindName(),
          resolvedApiIdentity: hit.resolvedApiIdentity,
          importSource: hit.importSource,
          affectedNodeVersion: rule.targetMajor,
          targetNodeVersion: targetMajor,
          status: rule.status,
          explanation: `${rule.explanation} (${hit.reason})`,
          compatibilityEvidence: rule.evidence,
          recommendedFix: rule.recommendedFix,
          confidence: ctx.isTestOrMock && hit.confidence === 'SAFE' ? 'REVIEW' : hit.confidence,
          documentationUrl: rule.documentationUrl,
          isTestOrMock: ctx.isTestOrMock,
        });
      }
    }

    project.removeSourceFile(sf);
    if (useCache) AST_CACHE.set(hash, { findings: fileFindings, syntaxErrors: fileSyntaxErrors });
    for (const err of fileSyntaxErrors) syntaxErrors.push({ file: rel, ...err });
    for (const f of fileFindings) findings.push({ file: rel, ...f });
  }

  return {
    filesScanned: files.length,
    filesParsedWithAst,
    filesSkippedByPreFilter,
    cacheHits,
    syntaxErrors,
    findings,
    durationMs: Math.round((performance.now() - started) * 100) / 100,
  };
}
