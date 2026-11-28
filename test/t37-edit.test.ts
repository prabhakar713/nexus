import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Project } from 'ts-morph';
import { SiteBuilder, applyEdits, changedHunks, type Site } from '../src/core/edit.js';
import { unifiedDiff, unifiedDiffNewFile } from '../src/core/diff.js';

/** T37: the additive pieces of edit.ts and diff.ts (Site.proposal, leftAt, changedHunks, unifiedDiffNewFile). */
describe('Site.proposal and SiteBuilder.leftAt', () => {
  it('a REVIEW site with a proposal keeps edits empty and carries the proposal; lines come from the offsets', () => {
    const text = 'a\nbb\nccc\n';
    const b = new SiteBuilder(text);
    const proposal = { edits: [{ start: 2, end: 4, text: 'X' }], note: 'n', adds: [{ file: 'h.js', text: 't' }] };
    const s = b.leftAt('REVIEW', 'r', 2, 9, proposal);
    expect(s).toMatchObject({ confidence: 'REVIEW', reason: 'r', startLine: 2, endLine: 3, edits: [] });
    expect(s.proposal).toBe(proposal);
    expect(b.sites).toHaveLength(1);
  });
  it('without a proposal the site has no proposal key; UNPROVEN works; an empty range is one line', () => {
    const b = new SiteBuilder('x\ny\n');
    const s = b.leftAt('UNPROVEN', 'u', 2, 2);
    expect('proposal' in s).toBe(false);
    expect(s).toMatchObject({ confidence: 'UNPROVEN', startLine: 2, endLine: 2, edits: [] });
  });
  it('left() on a syntax node never carries a proposal by itself; a proposal can be attached to it', () => {
    const sf = new Project({ useInMemoryFileSystem: true }).createSourceFile('a.js', 'const a = 1;\nlet b = 2;\n');
    const b = new SiteBuilder(sf.getFullText());
    const site: Site = b.left('REVIEW', 'x', sf.getStatements()[1]!);
    expect(site).toMatchObject({ startLine: 2, endLine: 2, edits: [] });
    expect(site.proposal).toBeUndefined();
    site.proposal = { edits: [{ start: 13, end: 16, text: 'const' }], note: 'n' };
    expect(applyEdits(sf.getFullText(), site.proposal.edits)).toBe('const a = 1;\nconst b = 2;\n');
  });
});

describe('changedHunks', () => {
  it('returns the changed region after the edit, widened to whole lines', () => {
    const before = 'one\ntwo\nthree\nfour\n';
    expect(changedHunks(before, [{ start: 4, end: 7, text: 'TWO!' }])).toEqual(['TWO!']);
    expect(changedHunks(before, [{ start: 5, end: 6, text: 'W' }])).toEqual(['tWo']);
  });
  it('merges regions on overlapping or adjacent lines, keeps separated regions apart', () => {
    const before = 'a\nb\nc\nd\ne\n';
    expect(changedHunks(before, [{ start: 0, end: 1, text: 'A' }, { start: 2, end: 3, text: 'B' }])).toEqual(['A\nB']);
    expect(changedHunks(before, [{ start: 0, end: 1, text: 'A' }, { start: 4, end: 5, text: 'C' }])).toEqual(['A', 'C']);
    expect(changedHunks(before, [{ start: 4, end: 5, text: 'C' }, { start: 0, end: 1, text: 'A' }])).toEqual(['A', 'C']);
  });
  it('multi-line insertions, pure insertions and deletions', () => {
    const before = 'a\nb\nc\n';
    expect(changedHunks(before, [{ start: 2, end: 2, text: 'x\ny\n' }])).toEqual(['x\ny']);
    expect(changedHunks(before, [{ start: 2, end: 4, text: '' }])).toEqual(['c']);
    expect(changedHunks('abc', [{ start: 1, end: 1, text: 'Z' }])).toEqual(['aZbc']);
  });
  it('CRLF text compares as LF; the input is not mutated; no edits give no hunks', () => {
    const before = 'a\r\nb\r\nc\r\n';
    expect(changedHunks(before, [{ start: 3, end: 4, text: 'B\r\nB2' }])).toEqual(['B\nB2']);
    expect(before).toBe('a\r\nb\r\nc\r\n');
    expect(changedHunks('a\n', [])).toEqual([]);
  });
});

describe('unifiedDiffNewFile', () => {
  it('headers say new file from /dev/null and every line is added', () => {
    const d = unifiedDiffNewFile('lib/h.js', 'x\ny\n');
    expect(d).toContain('diff --git a/lib/h.js b/lib/h.js');
    expect(d).toContain('new file mode 100644');
    expect(d).toContain('--- /dev/null');
    expect(d).toContain('+++ b/lib/h.js');
    expect(d).toContain('@@ -0,0 +1,2 @@');
    expect(d).toContain('+x\n+y');
    expect(d).not.toMatch(/^-[^-]/m);
    expect(unifiedDiffNewFile('e.js', '')).toBe('');
  });
  it('differs from an edit diff only in the header, and is a diff that git apply accepts', () => {
    const edit = unifiedDiff('f.txt', 'a\n', 'a\nb\n');
    expect(edit).toContain('--- a/f.txt');
    const dir = mkdtempSync(path.join(tmpdir(), 'nx-newfile-'));
    const patch = path.join(dir, 'p.diff');
    writeFileSync(patch, unifiedDiffNewFile('made.txt', 'hello\nworld') + '\n');
    const r = spawnSync('git', ['apply', '--check', '--unsafe-paths', '--directory', '.', patch], { cwd: dir, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
  });
});
