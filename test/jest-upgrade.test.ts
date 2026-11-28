import { describe, it, expect } from 'vitest';
import { Project } from 'ts-morph';
import { analyseJestUpgrade, runOnText } from '../src/recipes/jest-30.js';

describe('nexus.jest-upgrade', () => {
  it('rewrites jest.resetModuleRegistry() and expect(...).toThrowError(...) idempotently', () => {
    const input = [
      `test('resets and throws', () => {`,
      `  jest.resetModuleRegistry();`,
      `  expect(() => { throw new Error('boom'); }).toThrowError('boom');`,
      `});`,
      ``,
    ].join('\n');

    const first = runOnText('test/sample.test.ts', input);
    expect(first.edits).toBe(2);
    expect(first.text).toContain('jest.resetModules();');
    expect(first.text).toContain(`.toThrow('boom');`);

    // Idempotent second pass
    const second = runOnText('test/sample.test.ts', first.text);
    expect(second.edits).toBe(0);
    expect(second.text).toBe(first.text);
  });

  it('supports @jest/globals named imports', () => {
    const input = [
      `import { jest, expect, test } from '@jest/globals';`,
      `test('x', () => {`,
      `  jest.resetModuleRegistry();`,
      `  expect(() => {}).toThrowError();`,
      `});`,
    ].join('\n');

    const r = runOnText('test/globals.test.ts', input);
    expect(r.edits).toBe(2);
    expect(r.text).toContain('jest.resetModules();');
    expect(r.text).toContain('.toThrow();');
  });

  it('leaves locally shadowed jest/expect and unrelated objects untouched', () => {
    const input = [
      `const jest = { resetModuleRegistry() {} };`,
      `const expect = (v: unknown) => ({ toThrowError(_s: string) {} });`,
      `jest.resetModuleRegistry();`,
      `expect(1).toThrowError('nope');`,
      `const helper = { toThrowError() {} };`,
      `helper.toThrowError();`,
    ].join('\n');

    const project = new Project({ useInMemoryFileSystem: true });
    const sf = project.createSourceFile('shadow.ts', input);
    expect(analyseJestUpgrade(sf)).toHaveLength(0);
    expect(runOnText('shadow.ts', input).edits).toBe(0);
  });
});
