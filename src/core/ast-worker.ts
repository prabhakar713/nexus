/**
 * Worker-thread AST analysis runner (Phase 5).
 * Lives in src/core/ so src/detect/ remains 100% pure for sandbox checks.
 */
import { parentPort } from 'node:worker_threads';
import { newAnalysisProject } from './project.js';
import { analyseSourceFile, fingerprintSourceFindings, type SourceAnalysis } from '../detect/index.js';

export interface AstWorkerInputItem {
  rel: string;
  text: string;
}

export interface AstWorkerRequest {
  items: AstWorkerInputItem[];
  includeFingerprints?: boolean;
}

export interface AstWorkerItemResult {
  rel: string;
  analysis?: SourceAnalysis;
  fingerprints?: Array<[string, string]>;
  error?: string;
}

if (parentPort) {
  parentPort.on('message', (req: AstWorkerRequest) => {
    const project = newAnalysisProject();
    const results: AstWorkerItemResult[] = [];
    for (const item of req.items) {
      try {
        const sf = project.createSourceFile('/' + item.rel.replace(/\\/g, '/'), item.text, { overwrite: true });
        try {
          const analysis = analyseSourceFile(sf, item.rel);
          const fingerprints = req.includeFingerprints
            ? [...fingerprintSourceFindings(sf, item.rel, analysis.findings).entries()]
            : undefined;
          results.push({ rel: item.rel, analysis, ...(fingerprints ? { fingerprints } : {}) });
        } finally {
          project.removeSourceFile(sf);
        }
      } catch (e) {
        results.push({ rel: item.rel, error: e instanceof Error ? e.message : String(e) });
      }
    }
    parentPort!.postMessage({ results });
  });
}
