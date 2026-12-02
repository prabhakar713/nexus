/**
 * Signed Offline Auditor Evidence Pack (Phase 7).
 *
 * Bundles migration report, CycloneDX SBOM (when lockfile exists),
 * deterministic module-graph Mermaid diagram, tool version, SHA-256 checksums,
 * and an optional HMAC-SHA256 signature.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildReport } from '../commands/report.js';
import { buildSbom } from '../commands/sbom.js';
import { redactSecrets } from '../core/egress.js';
import { isInsideReal } from '../core/inside.js';
import { writeOutputAtomic } from '../core/safe-write.js';
import { NEXUS_VERSION } from '../core/version.js';
import { buildModuleSymbolGraph } from '../intelligence/module-graph.js';
import { moduleGraphToDiagram } from '../visuals/generators.js';
import { renderMermaid } from '../visuals/render.js';

export interface EvidencePackFileDigest {
  file: string;
  sha256: string;
  bytes: number;
}

export interface EvidencePackManifest {
  schema: 1;
  kind: 'nexus-evidence-pack/1';
  nexusVersion: string;
  nodeVersion: string;
  createdAt: string;
  projectDir: string;
  fromMajor: number;
  toMajor: number;
  files: EvidencePackFileDigest[];
  hmacSha256?: string;
}

export interface EvidencePackVerifyResult {
  valid: boolean;
  errors: string[];
  filesChecked: number;
  signatureVerified: boolean | null;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

function canonicalFilesDigest(files: EvidencePackFileDigest[]): string {
  return JSON.stringify([...files].sort((a, b) => a.file.localeCompare(b.file)));
}

export async function createEvidencePack(
  projectDir: string,
  outDir: string,
  opts: { from?: number; to?: number; signingSecret?: string } = {},
): Promise<{ outDir: string; manifestPath: string; manifest: EvidencePackManifest }> {
  const root = path.resolve(projectDir);
  const absOut = path.resolve(outDir);
  if (isInsideReal(root, absOut)) {
    throw new Error(`Refusing to write evidence pack inside scanned project directory: ${absOut}`);
  }

  const fromMajor = opts.from ?? 18;
  const toMajor = opts.to ?? 24;
  const report = await buildReport(root, fromMajor, toMajor);
  const moduleGraph = await buildModuleSymbolGraph(root);
  const mermaid = renderMermaid(moduleGraphToDiagram(moduleGraph));

  const artifacts: Array<{ file: string; content: string }> = [
    { file: 'report.json', content: redactSecrets(JSON.stringify(report, null, 2) + '\n') },
    { file: 'module-graph.mmd', content: redactSecrets(mermaid) },
  ];

  try {
    const sbom = buildSbom(root);
    artifacts.push({ file: 'sbom.json', content: redactSecrets(JSON.stringify(sbom, null, 2) + '\n') });
  } catch {
    // Project may lack a supported lockfile; omit sbom.json cleanly.
  }

  const fileDigests: EvidencePackFileDigest[] = [];
  for (const a of artifacts) {
    const target = path.join(absOut, a.file);
    const bytes = Buffer.from(a.content, 'utf8');
    writeOutputAtomic(target, bytes);
    fileDigests.push({ file: a.file, sha256: sha256Hex(bytes), bytes: bytes.length });
  }

  const manifest: EvidencePackManifest = {
    schema: 1,
    kind: 'nexus-evidence-pack/1',
    nexusVersion: NEXUS_VERSION,
    nodeVersion: process.version,
    createdAt: new Date().toISOString(),
    projectDir: root,
    fromMajor,
    toMajor,
    files: fileDigests,
  };

  if (opts.signingSecret) {
    manifest.hmacSha256 = createHmac('sha256', opts.signingSecret)
      .update(canonicalFilesDigest(fileDigests))
      .digest('hex');
  }

  const manifestPath = path.join(absOut, 'manifest.json');
  writeOutputAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { outDir: absOut, manifestPath, manifest };
}

export function verifyEvidencePack(packDir: string, signingSecret?: string): EvidencePackVerifyResult {
  const absDir = path.resolve(packDir);
  const manifestPath = path.join(absDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    return { valid: false, errors: ['Missing manifest.json'], filesChecked: 0, signatureVerified: null };
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as EvidencePackManifest;
  const errors: string[] = [];
  let filesChecked = 0;

  for (const entry of manifest.files) {
    const target = path.resolve(absDir, entry.file);
    if (!isInsideReal(absDir, target)) {
      errors.push(`Path escape in manifest: ${entry.file}`);
      continue;
    }
    if (!existsSync(target)) {
      errors.push(`Missing artifact: ${entry.file}`);
      continue;
    }
    filesChecked++;
    const actual = sha256Hex(readFileSync(target));
    if (actual !== entry.sha256) {
      errors.push(`Checksum mismatch for ${entry.file}`);
    }
  }

  let signatureVerified: boolean | null = null;
  if (signingSecret) {
    if (!manifest.hmacSha256) {
      signatureVerified = false;
      errors.push('Missing hmacSha256 signature in manifest.json');
    } else {
      const expected = createHmac('sha256', signingSecret)
        .update(canonicalFilesDigest(manifest.files))
        .digest('hex');
      const a = Buffer.from(manifest.hmacSha256, 'hex');
      const b = Buffer.from(expected, 'hex');
      signatureVerified = a.length === b.length && timingSafeEqual(a, b);
      if (!signatureVerified) {
        errors.push('Invalid hmacSha256 signature');
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    filesChecked,
    signatureVerified,
  };
}
