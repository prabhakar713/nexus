import { lstatSync, readFileSync, statSync } from 'node:fs';
import { MAX_FILE_BYTES } from './files.js';

export interface SourceMapInspectResult {
  valid: boolean;
  version?: number;
  sourceCount: number;
  hasSourcesContent: boolean;
  reason?: string;
}

export function inspectSourceMapContent(rawJson: string): SourceMapInspectResult {
  if (Buffer.byteLength(rawJson, 'utf8') > MAX_FILE_BYTES) {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'larger-than-2-mib' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'invalid-json' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'not-an-object' };
  }
  const rec = parsed as Record<string, unknown>;
  if (rec.version !== 3) {
    return {
      valid: false,
      ...(typeof rec.version === 'number' ? { version: rec.version } : {}),
      sourceCount: 0,
      hasSourcesContent: false,
      reason: 'unsupported-version',
    };
  }
  const sources = Array.isArray(rec.sources) ? rec.sources : [];
  const hasSourcesContent = Array.isArray(rec.sourcesContent) && rec.sourcesContent.length > 0;
  return {
    valid: true,
    version: 3,
    sourceCount: sources.length,
    hasSourcesContent,
  };
}

export function inspectSourceMapFile(absPath: string): SourceMapInspectResult {
  let lst;
  try {
    lst = lstatSync(absPath);
  } catch {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'not-found' };
  }
  if (lst.isSymbolicLink()) {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'symbolic-link' };
  }
  if (statSync(absPath).size > MAX_FILE_BYTES) {
    return { valid: false, sourceCount: 0, hasSourcesContent: false, reason: 'larger-than-2-mib' };
  }
  const raw = readFileSync(absPath, 'utf8');
  return inspectSourceMapContent(raw);
}
