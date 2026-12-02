/**
 * Incremental Content-Hash Detect Cache (Phase 19 / P2).
 *
 * Caches per-file `SourceAnalysis` ({ findings, unproven }) keyed by
 * `fileKey` + SHA-256 of file bytes + NEXUS version + rule count, so unchanged
 * files skip `ts-morph` AST parsing across repeated scans.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DetectCache, SourceAnalysis } from '../detect/index.js';
import { RULES } from '../detect/rules.js';
import { NEXUS_VERSION } from './version.js';
import { writeOutputAtomic } from './safe-write.js';

interface CacheEntry {
  contentSha256: string;
  ruleSetKey: string;
  analysis: SourceAnalysis;
}

export class FileSystemDetectCache implements DetectCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly ruleSetKey = `${NEXUS_VERSION}:${RULES.length}`;
  private readonly cachePath: string;
  public hits = 0;
  public misses = 0;

  constructor(cachePath: string) {
    this.cachePath = path.resolve(cachePath);
    if (existsSync(this.cachePath)) {
      try {
        const raw = JSON.parse(readFileSync(this.cachePath, 'utf8')) as { entries?: Record<string, CacheEntry> };
        for (const [k, v] of Object.entries(raw.entries ?? {})) {
          this.entries.set(k, v);
        }
      } catch {
        // Ignore corrupt cache; rebuild cleanly
      }
    }
  }

  private hashBytes(bytes: Buffer): string {
    return createHash('sha256').update(bytes).digest('hex');
  }

  get(fileKey: string, contentBytes: Buffer): SourceAnalysis | null {
    const entry = this.entries.get(fileKey);
    if (!entry || entry.ruleSetKey !== this.ruleSetKey) {
      this.misses++;
      return null;
    }
    if (entry.contentSha256 !== this.hashBytes(contentBytes)) {
      this.misses++;
      return null;
    }
    this.hits++;
    return entry.analysis;
  }

  set(fileKey: string, contentBytes: Buffer, analysis: SourceAnalysis): void {
    this.entries.set(fileKey, {
      contentSha256: this.hashBytes(contentBytes),
      ruleSetKey: this.ruleSetKey,
      analysis,
    });
  }

  flush(): void {
    mkdirSync(path.dirname(this.cachePath), { recursive: true });
    writeOutputAtomic(
      this.cachePath,
      Buffer.from(
        JSON.stringify({ schema: 1, entries: Object.fromEntries(this.entries.entries()) }, null, 2) + '\n',
        'utf8',
      ),
    );
  }
}
