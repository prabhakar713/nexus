import type { SourceFile } from 'ts-morph';
import type { Site } from '../../core/edit.js';
import type { RecipeContext, Risk } from '../../core/recipe.js';

/**
 * T37 REVIEW-suggest entries (framework extension E4). A suggestion is NOT a recipe: it never rewrites anything on its own.
 * Its analyser returns Sites like a recipe does, but a REVIEW site may carry a `proposal` (the exact edit a human may accept
 * with `nexus suggest --accept <site-id>`). Every site keeps `edits: []`, so no runner can ever write it.
 * Analysers are pure functions of (parsed source or config text, context); they obey test/sandbox.test.ts like every module under src/recipes.
 */

/** Project facts a suggestion may read, as plain data (built outside the sandbox by src/commands/suggest.ts). Every field is optional: missing means "unknown". */
export interface SuggestContext extends RecipeContext {
  /** True when the project already sets --dns-result-order or calls dns.setDefaultResultOrder somewhere. */
  dnsOrderConfigured?: boolean;
  /** Module-mocking or bundling tools in package.json that key on the bare built-in name (jest below 27, webpack below 5, proxyquire, mock-require, rewire, mock-fs). */
  mockingTools?: string[];
}

export interface SuggestMeta {
  /** Real catalogue id, for example nexus.suggest.process-assert. */
  id: string;
  description: string;
  /** What the analyser reads: parsed source files, or the text of config files routed by `files`. */
  kind: 'code' | 'config';
  risk: Risk;
  bankingSensitive: boolean;
  /** Node majors on which the old code can occur (catalogue column "affects Node"). */
  affects: number[];
  /** Deprecation id, when there is one. */
  dep?: string;
  /** True when a proposal can carry edits that `--accept` applies. False for advice only (a command or a decision), which is never applied. */
  applicable: boolean;
  /** True for the explicit no-op entry (the deprecation was revoked): it never reports a site. */
  noop?: boolean;
  /** Why this is NOT an automatic rewrite (research/capability-design/recipes/REJECTED.md). */
  why: string;
}

export interface CodeSuggestion extends SuggestMeta {
  kind: 'code';
  analyse(sf: SourceFile, ctx?: SuggestContext): Site[];
}

export interface ConfigSuggestion extends SuggestMeta {
  kind: 'config';
  /** Globs (relative to the project) of the files this analyser reads. Dotfiles are included; .env files are never listed. */
  files: string[];
  analyse(file: { path: string; text: string }, ctx?: SuggestContext): Site[];
}

export type Suggestion = CodeSuggestion | ConfigSuggestion;
