import { describe, it, expect } from 'vitest';
import { runCaseFile } from './t35-case-runner.js';
import { loadCaseFile } from './catalogue-cases.js';
import { getRecipe } from '../src/recipes/index.js';

// T35 corpus: every case and lookalike of the five NEW case files, through the shared harness.
const NEW_IDS = ['nexus.add-new-to-node-classes', 'nexus.crypto-hash-ctor', 'nexus.rsa-pss-options', 'nexus.process-mainmodule', 'nexus.sys-to-util'];

describe('T35 corpus: the five new recipes are registered and their case files exist', () => {
  for (const id of NEW_IDS) {
    it(`${id} is registered with the floor the case file states`, () => {
      const r = getRecipe(id);
      expect(r.risk).toBe('low');
      expect(r.bankingSensitive).toBe(false);
      expect(loadCaseFile(id).cases.length).toBeGreaterThan(0);
      if (id === 'nexus.rsa-pss-options') expect(r.outputFloor).toBe('16.10.0');
      else expect(r.outputFloor).toBeUndefined();
    });
  }
});

for (const id of NEW_IDS) runCaseFile(id);
