import { readFileSync } from 'node:fs';
import path from 'node:path';
import { X509Certificate, type KeyObject } from 'node:crypto';
import fg from 'fast-glob';
import type { FileStatus } from '../core/files.js';

export interface CertFact {
  file: string;
  index: number;
  keyType: string;
  bits: number | null;
  validTo: string;
  weak: boolean;
}

export interface CertsReport {
  dir: string;
  certificates: CertFact[];
  privateKeys: Array<{ file: string; kind: 'private-key-present' }>;
  cannotInspect: Array<{ file: string; kind: 'cannot-inspect' }>;
  /** Per-file status. A file that could not be read or parsed is an error (the CLI exits 2), never silently dropped. */
  files: FileStatus[];
  errors: Array<{ file: string; message: string }>;
}

const CURVE_BITS: Record<string, number> = {
  prime256v1: 256, secp256r1: 256, 'P-256': 256,
  secp384r1: 384, 'P-384': 384,
  secp521r1: 521, 'P-521': 521,
  secp224r1: 224, 'P-224': 224,
  prime192v1: 192, secp192r1: 192,
  secp256k1: 256,
};

function curveBits(name: string): number | null {
  if (CURVE_BITS[name] !== undefined) return CURVE_BITS[name];
  const m = name.match(/(\d{3})/);
  return m ? Number(m[1]) : null;
}

function keyFacts(key: KeyObject): { keyType: string; bits: number | null } {
  const keyType = key.asymmetricKeyType ?? 'unknown';
  const details = key.asymmetricKeyDetails;
  if (details?.modulusLength) return { keyType, bits: details.modulusLength };
  if (details?.namedCurve) return { keyType, bits: curveBits(details.namedCurve) };
  return { keyType, bits: null };
}

function isWeak(keyType: string, bits: number | null): boolean {
  if (bits === null) return false;
  if (keyType === 'rsa' || keyType === 'dsa' || keyType === 'dh') return bits < 2048;
  if (keyType === 'ec') return bits < 224;
  return false;
}

function certificatesIn(pem: string, file: string): CertFact[] {
  const parts = pem.split(/(?=-----BEGIN CERTIFICATE-----)/g);
  const out: CertFact[] = [];
  let index = 0;
  for (const part of parts) {
    const start = part.indexOf('-----BEGIN CERTIFICATE-----');
    const end = part.indexOf('-----END CERTIFICATE-----');
    if (start < 0 || end < 0) continue;
    const block = part.slice(start, end + '-----END CERTIFICATE-----'.length);
    const cert = new X509Certificate(block);
    const facts = keyFacts(cert.publicKey);
    const valid = new Date(cert.validTo);
    out.push({
      file,
      index,
      keyType: facts.keyType,
      bits: facts.bits,
      validTo: Number.isNaN(valid.getTime()) ? cert.validTo : valid.toISOString(),
      weak: isWeak(facts.keyType, facts.bits),
    });
    index++;
  }
  return out;
}

export async function inventoryCerts(dir: string): Promise<CertsReport> {
  const root = path.resolve(dir);
  const files = (await fg(['**/*.{pem,crt,cer,cert,p12,pfx,jks}'], {
    cwd: root, onlyFiles: true, dot: true, followSymbolicLinks: false,
    ignore: ['**/node_modules/**', '**/.git/**'],
  })).sort();
  const certificates: CertFact[] = [];
  const privateKeys: CertsReport['privateKeys'] = [];
  const cannotInspect: CertsReport['cannotInspect'] = [];
  const statuses: FileStatus[] = [];
  const errors: CertsReport['errors'] = [];
  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (ext === '.p12' || ext === '.pfx' || ext === '.jks') {
      cannotInspect.push({ file: rel, kind: 'cannot-inspect' });
      statuses.push({ file: rel, status: 'skipped', reason: 'binary keystore, cannot be inspected' });
      continue;
    }
    try {
      const text = readFileSync(path.join(root, rel), 'utf8');
      if (text.includes('PRIVATE KEY')) {
        privateKeys.push({ file: rel, kind: 'private-key-present' });
      } else {
        certificates.push(...certificatesIn(text, rel));
      }
      statuses.push({ file: rel, status: 'ok' });
    } catch {
      // The parser message can quote file content, so only a fixed reason is reported.
      errors.push({ file: rel, message: 'could not be read or parsed as a certificate' });
      statuses.push({ file: rel, status: 'error', reason: 'could not be read or parsed as a certificate' });
    }
  }
  return { dir: root, certificates, privateKeys, cannotInspect, files: statuses, errors };
}
