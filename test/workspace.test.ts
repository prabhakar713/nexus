/** T55: nexus.workspace.json reader (UX design 08 section 8). */
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MAX_LEVELS_UP, WORKSPACE_FILE, WorkspaceSchema, loadWorkspace, parseWorkspace, stripBom } from '../src/core/workspace.js';
import { NexusRefusal } from '../src/core/error-catalogue.js';

const GOOD = { schema: 'nexus.workspace/1', evidenceRoot: 'C:/w/evidence', tempRoot: 'C:/w/tmp', provider: 'auto', nodeBins: { '14': 'C:/w/node/v14/node.exe', '18': 'C:/w/node/v18/node.exe' }, leapHost: 'registry.example.invalid' };
const tmp = (): string => mkdtempSync(path.join(tmpdir(), 'nx-ws-'));
const refusal = (fn: () => unknown): NexusRefusal => { try { fn(); } catch (e) { return e as NexusRefusal; } throw new Error('did not throw'); };

describe('workspace schema', () => {
  it('accepts the example of the design and an object with only the schema field', () => {
    expect(WorkspaceSchema.parse(GOOD)).toEqual(GOOD);
    expect(parseWorkspace(JSON.stringify({ schema: 'nexus.workspace/1' }))).toEqual({ schema: 'nexus.workspace/1' });
  });
  it('strict: unknown keys, a wrong schema id, a bad provider, a bad node major and a URL as host are refused with NX-E110', () => {
    for (const bad of [
      { ...GOOD, extra: 1 }, { ...GOOD, schema: 'nexus.workspace/2' }, { ...GOOD, provider: 'podman' }, { ...GOOD, nodeBins: { x: 'C:/n.exe' } },
      { ...GOOD, leapHost: 'https://registry.example.invalid/npm' }, { ...GOOD, leapHost: 'host:8080' }, { ...GOOD, leapHost: 'user@host' }, { ...GOOD, evidenceRoot: 'https://x.invalid/e' }, [],
    ]) {
      const r = refusal(() => parseWorkspace(JSON.stringify(bad)));
      expect(r.code, JSON.stringify(bad)).toBe('NX-E110');
    }
  });
  it('secret-like keys are refused with NX-E110, at any depth, without echoing a value', () => {
    for (const key of ['token', 'password', 'auth', '_authToken', 'secret', 'apiKey', 'credentials', 'npmToken', 'bearer']) {
      const r = refusal(() => parseWorkspace(JSON.stringify({ ...GOOD, [key]: 'FAKE_SECRET_DO_NOT_LEAK_77' })));
      expect(r.code, key).toBe('NX-E110');
      expect(r.message).toContain('looks like a secret');
      expect(r.message).not.toContain('FAKE_SECRET');
    }
    const deep = refusal(() => parseWorkspace(JSON.stringify({ ...GOOD, nodeBins: { '18': 'C:/n.exe', token: 'x' } })));
    expect(deep.message).toContain('looks like a secret');
  });
  it('a URL with credentials is refused and the message does not repeat it', () => {
    const r = refusal(() => parseWorkspace(JSON.stringify({ ...GOOD, evidenceRoot: 'https://user:FAKE_PW_9@host.invalid/x' })));
    expect(r.code).toBe('NX-E110');
    expect(r.message).not.toContain('FAKE_PW_9');
  });
  it('invalid JSON is NX-E110; a BOM is stripped', () => {
    expect(refusal(() => parseWorkspace('{')).code).toBe('NX-E110');
    expect(parseWorkspace('\uFEFF' + JSON.stringify(GOOD))).toEqual(GOOD);
    expect(stripBom('\uFEFFabc')).toBe('abc');
    expect(stripBom('abc')).toBe('abc');
  });
});

describe('loadWorkspace', () => {
  it('finds the file in the start folder and in parents up to 3 levels, nearest first; null beyond or when absent', () => {
    const root = tmp();
    const deep = path.join(root, 'a', 'b', 'c', 'd');
    mkdirSync(deep, { recursive: true });
    expect(loadWorkspace(deep)).toBeNull();
    writeFileSync(path.join(root, WORKSPACE_FILE), JSON.stringify(GOOD));
    expect(loadWorkspace(deep)).toBeNull(); // 4 levels up: out of reach
    expect(MAX_LEVELS_UP).toBe(3);
    const c = path.join(root, 'a', 'b', 'c');
    const found = loadWorkspace(c)!; // 3 levels up
    expect(found.dir).toBe(root);
    expect(found.workspace.leapHost).toBe('registry.example.invalid');
    writeFileSync(path.join(root, 'a', WORKSPACE_FILE), JSON.stringify({ schema: 'nexus.workspace/1', provider: 'docker' }));
    expect(loadWorkspace(c)!.workspace.provider).toBe('docker'); // nearest wins
  });
  it('reads a BOM-prefixed file, refuses UTF-16 with NX-E501 and an invalid file with NX-E110', () => {
    const d = tmp();
    writeFileSync(path.join(d, WORKSPACE_FILE), '\uFEFF' + JSON.stringify(GOOD));
    expect(loadWorkspace(d)!.workspace.provider).toBe('auto');
    writeFileSync(path.join(d, WORKSPACE_FILE), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(GOOD), 'utf16le')]));
    expect(refusal(() => loadWorkspace(d)).code).toBe('NX-E501');
    writeFileSync(path.join(d, WORKSPACE_FILE), '{"schema":"nexus.workspace/1","token":"x"}');
    expect(refusal(() => loadWorkspace(d)).code).toBe('NX-E110');
  });
  it('reports insideProject when the folder holds a package.json', () => {
    const d = tmp();
    writeFileSync(path.join(d, WORKSPACE_FILE), JSON.stringify(GOOD));
    expect(loadWorkspace(d)!.insideProject).toBe(false);
    writeFileSync(path.join(d, 'package.json'), '{}');
    expect(loadWorkspace(d)!.insideProject).toBe(true);
  });
});
