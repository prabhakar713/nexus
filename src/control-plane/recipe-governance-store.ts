/**
 * File-system persistence adapter for RecipeGovernanceRegistry (Phase 10/12+).
 * Lives outside src/recipes/ to preserve recipe sandbox purity (test/sandbox.test.ts).
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeOutputAtomic } from '../core/safe-write.js';
import type { GovernedRecipeProposal, RecipeGovernanceStore } from '../recipes/governance.js';

export class FileSystemRecipeGovernanceStore implements RecipeGovernanceStore {
  private readonly storePath: string;

  constructor(storePath: string) {
    this.storePath = storePath;
  }

  load(): GovernedRecipeProposal[] {
    if (!existsSync(this.storePath)) return [];
    return JSON.parse(readFileSync(this.storePath, 'utf8')) as GovernedRecipeProposal[];
  }

  save(items: GovernedRecipeProposal[]): void {
    const abs = path.resolve(this.storePath);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeOutputAtomic(abs, Buffer.from(JSON.stringify(items, null, 2) + '\n', 'utf8'));
  }
}
