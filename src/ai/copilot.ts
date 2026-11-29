/**
 * Evidence-Grounded AI Migration Copilot (Phase 4).
 *
 * Combines `understandProject`, `MigrationKnowledgeEngine`, `retrieveMigrationContext`,
 * and optional `AiProvider` with full deterministic fallback when AI is unavailable.
 */

import path from 'node:path';
import { understandProject } from './project-understanding.js';
import { retrieveMigrationContext } from './retrieval.js';
import { createAiProvider, type AiProvider } from './provider.js';
import { sanitizeUntrustedInput } from './safety.js';
import { MigrationKnowledgeEngine } from './knowledge-engine.js';

export interface CopilotResponse {
  schema: 1;
  dir: string;
  question: string;
  mode: 'deterministic-evidence' | 'ai-assisted';
  answer: string;
  evidenceRefs: string[];
  recommendedCommands: string[];
}

export async function askMigrationCopilot(
  dir: string,
  question: string,
  opts: { fromMajor?: number; toMajor?: number; provider?: AiProvider } = {},
): Promise<CopilotResponse> {
  const absDir = path.resolve(dir);
  const fromMajor = opts.fromMajor ?? 18;
  const toMajor = opts.toMajor ?? 24;
  const provider = opts.provider ?? createAiProvider({ kind: 'none' });

  const understanding = await understandProject(absDir);
  const kb = new MigrationKnowledgeEngine();
  const safeQ = sanitizeUntrustedInput(question).sanitized;
  const retrieved = await retrieveMigrationContext(absDir, {
    file: understanding.entryPoints[0] ?? 'package.json',
    topic: safeQ,
    fromMajor,
    toMajor,
  });
  const kbHits = kb.query({ fromMajor, toMajor, topic: safeQ.split(/\s+/)[0] }).slice(0, 5);

  const evidenceRefs = [
    ...retrieved.knowledgeEntries.map((k) => k.id),
    ...kbHits.map((k) => k.id),
  ].filter((v, i, a) => a.indexOf(v) === i);

  const frameworks = understanding.frameworks.detected.map((f) => f.displayName);
  const detSummary = [
    `Project (entryPoints=${understanding.entryPoints.length}, routes=${understanding.routes.length}, frameworks=${frameworks.join(', ') || 'none'}) upgrading Node ${fromMajor} -> ${toMajor}.`,
    evidenceRefs.length > 0 ? `Relevant KB/recipe evidence: ${evidenceRefs.join(', ')}.` : 'No specific breaking KB matches for this query.',
    `Recommended next checks: run \`nexus preview\`, \`nexus audit-security\`, and \`nexus baseline check\`.`,
  ].join(' ');

  if (provider.available) {
    try {
      const res = await provider.complete(
        'You are the NEXUS Migration Copilot. Answer concisely using ONLY the provided repository metadata and KB evidence.',
        JSON.stringify({ question: safeQ, fromMajor, toMajor, frameworks, evidenceRefs, summary: detSummary }),
      );
      if (res?.text) {
        return {
          schema: 1,
          dir: absDir,
          question: safeQ,
          mode: 'ai-assisted',
          answer: res.text,
          evidenceRefs,
          recommendedCommands: ['nexus preview', 'nexus audit-security', 'nexus run --type-aware --write'],
        };
      }
    } catch {
      // Fall back to deterministic answer
    }
  }

  return {
    schema: 1,
    dir: absDir,
    question: safeQ,
    mode: 'deterministic-evidence',
    answer: detSummary,
    evidenceRefs,
    recommendedCommands: ['nexus preview', 'nexus audit-security', 'nexus run --type-aware --write'],
  };
}
