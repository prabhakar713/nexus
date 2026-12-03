import path from 'node:path';
import { listMatching, SOURCE_IGNORE } from './files.js';

export type FileFamily =
  | 'javascript'
  | 'typescript'
  | 'json'
  | 'yaml'
  | 'docker'
  | 'toml'
  | 'properties'
  | 'hcl'
  | 'protobuf'
  | 'xml'
  | 'shell'
  | 'other';

export interface ProgressReporter {
  step(n?: number): void;
  setMessage(msg: string): void;
  close(): void;
}

export class NoopProgressReporter implements ProgressReporter {
  constructor(private readonly onStep?: (n: number) => void) {}
  step(n = 1): void {
    this.onStep?.(n);
  }
  setMessage(_msg: string): void {}
  close(): void {}
}

export interface PolyglotSummary {
  totalFiles: number;
  counts: Record<FileFamily, number>;
}

const JS_EXT = new Set(['.js', '.cjs', '.mjs', '.jsx']);
const TS_EXT = new Set(['.ts', '.cts', '.mts', '.tsx']);

export function classifyPolyglotFile(relPath: string): FileFamily {
  const base = path.posix.basename(relPath.replace(/\\/g, '/'));
  const lower = base.toLowerCase();
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'docker';

  const ext = path.posix.extname(lower);
  if (TS_EXT.has(ext)) return 'typescript';
  if (JS_EXT.has(ext)) return 'javascript';
  if (ext === '.json' || ext === '.jsonc') return 'json';
  if (ext === '.yml' || ext === '.yaml') return 'yaml';
  if (ext === '.toml') return 'toml';
  if (ext === '.properties' || lower === '.npmrc' || lower === '.nvmrc' || lower === '.node-version') return 'properties';
  if (ext === '.tf' || ext === '.tfvars' || ext === '.hcl') return 'hcl';
  if (ext === '.proto') return 'protobuf';
  if (ext === '.xml') return 'xml';
  if (ext === '.sh' || ext === '.bash' || ext === '.zsh') return 'shell';
  return 'other';
}

export async function summarizePolyglotRepo(
  rootDir: string,
  progress: ProgressReporter = new NoopProgressReporter(),
): Promise<PolyglotSummary> {
  const counts: Record<FileFamily, number> = {
    javascript: 0,
    typescript: 0,
    json: 0,
    yaml: 0,
    docker: 0,
    toml: 0,
    properties: 0,
    hcl: 0,
    protobuf: 0,
    xml: 0,
    shell: 0,
    other: 0,
  };

  const files = await listMatching(rootDir, ['**/*'], SOURCE_IGNORE);
  for (const rel of files) {
    const family = classifyPolyglotFile(rel);
    counts[family]++;
    progress.step(1);
  }
  progress.close();

  return { totalFiles: files.length, counts };
}
