import { lstatSync } from 'node:fs';
import path from 'node:path';
import fg from 'fast-glob';
import { isMap, isScalar, parseDocument, type Document } from 'yaml';
import { readSourceFile, SOURCE_IGNORE } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import type { RawItem } from '../types.js';

/**
 * OpenAPI / Swagger files (T41, SPEC phase 3 section 1.4 `api-spec`). Files named `openapi` or `swagger` (`.yaml`, `.yml`, `.json`, any letter case) at the project root or up to
 * two levels under `docs/`, `api/`, `spec/`, `openapi/`. Parsed with the `yaml` package (JSON is YAML); ONLY counts are emitted: the number of `paths` keys and of HTTP operations,
 * and the value of `openapi` / `swagger` as `specVersion` (a version string, trimmed to the structural-literal rules). No path string, summary, server URL or example from the spec
 * is copied. A file that cannot be read or parsed, or that has neither key, is a REVIEW `spec-unreadable` item, never an error.
 */
const NAMES = '{openapi,swagger}.{yaml,yml,json}';
const DIRS = '{docs,api,spec,openapi}';
const OPERATIONS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function findSpecFiles(root: string): string[] {
  const patterns = [NAMES, `${DIRS}/${NAMES}`, `${DIRS}/*/${NAMES}`, `${DIRS}/*/*/${NAMES}`];
  const found = fg.sync(patterns, { cwd: root, ignore: SOURCE_IGNORE, onlyFiles: false, followSymbolicLinks: false, caseSensitiveMatch: false, dot: false });
  return found
    .filter((f) => { try { return !lstatSync(path.join(root, f)).isDirectory(); } catch { return false; } })
    .sort();
}

function unreadable(rel: string, specKind: 'openapi' | 'swagger'): RawItem<'api-spec'> {
  return makeItem('api-spec', specKind, rel, 1, { specKind, specVersion: null, pathCount: 0, operationCount: 0 }, { confidence: 'REVIEW', reason: 'spec-unreadable' });
}

export function readSpec(root: string, rel: string): RawItem<'api-spec'> {
  const nameKind: 'openapi' | 'swagger' = /^swagger\./i.test(path.posix.basename(rel)) ? 'swagger' : 'openapi';
  let text: string;
  try {
    const read = readSourceFile(path.join(root, rel));
    if (read.status === 'skipped') return unreadable(rel, nameKind);
    text = read.text;
  } catch { return unreadable(rel, nameKind); }
  let doc: Document.Parsed;
  try { doc = parseDocument(text, { prettyErrors: false }); } catch { return unreadable(rel, nameKind); }
  if (doc.errors.length > 0 || !isMap(doc.contents)) return unreadable(rel, nameKind);
  const versionNode = doc.get('openapi', true) ?? doc.get('swagger', true);
  const specKind: 'openapi' | 'swagger' = doc.has('openapi') ? 'openapi' : doc.has('swagger') ? 'swagger' : nameKind;
  if (!doc.has('openapi') && !doc.has('swagger')) return unreadable(rel, nameKind);
  let version: string | null = null;
  if (isScalar(versionNode) && (typeof versionNode.value === 'string' || typeof versionNode.value === 'number')) version = String(versionNode.value);
  if (version !== null && !/^[0-9A-Za-z.+-]{1,20}$/.test(version)) version = null;
  const keyNode = doc.contents.items.find((p) => isScalar(p.key) && (p.key.value === 'openapi' || p.key.value === 'swagger'))?.key;
  const range = isScalar(keyNode) && keyNode.range !== undefined && keyNode.range !== null ? keyNode.range : undefined;
  const line = range === undefined ? 1 : lineAt(text, range[0]);
  let pathCount = 0;
  let operationCount = 0;
  const paths = doc.get('paths', true);
  if (isMap(paths)) {
    for (const pair of paths.items) {
      pathCount++;
      if (isMap(pair.value)) for (const op of pair.value.items) if (isScalar(op.key) && typeof op.key.value === 'string' && OPERATIONS.has(op.key.value.toLowerCase())) operationCount++;
    }
  }
  return makeItem('api-spec', specKind, rel, line, { specKind, specVersion: version, pathCount, operationCount });
}

export function readOpenApi(root: string): RawItem<'api-spec'>[] {
  return findSpecFiles(root).map((f) => readSpec(root, f));
}
