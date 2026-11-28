import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  appendEntry, ChainError, entryHash, findForbiddenContent, GENESIS_PREV, isChainTimestamp, splitChainText, verifyChain, type ChainEntry,
} from '../src/core/hashchain.js';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import {
  FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E, FLEET_JSON_SHA256, JOURNAL_HEAD, LEDGER_HEADS, fixturePath, journalPrefix, ledgerPrefix, readFixture, toCrlf, withBom,
} from './phase3-helpers.js';

// T40 (F4-A01, A03 to A11, F5-A02, F5-A39): hash chain over the fleet ledger and memory journal fixtures.
const ledgerText = readFixture('fleet', 'ledger.sample.jsonl');
const ledgerLines = ledgerText.split('\n').filter((l) => l !== '');
const journalText = readFixture('memory-store', 'journal.jsonl');

const codes = (r: ReturnType<typeof verifyChain>): string[] => r.problems.map((p) => p.code);
const mutate = (lines: string[], f: (l: string[]) => void): string => { const c = [...lines]; f(c); return c.join('\n') + '\n'; };

describe('verifyChain: the fixture chains (heads are hand-verified with sed and shasum)', () => {
  it('F4-A01: the 19-line ledger verifies with the expected head and the L1 / L16 heads', () => {
    const r = verifyChain(ledgerText);
    expect(r.ok).toBe(true);
    expect(r.entries).toBe(19);
    expect(r.head).toBe(LEDGER_HEADS[19]);
    expect(r.headEntry).toEqual({ seq: 19, hash: LEDGER_HEADS[19], ts: '2026-11-09T10:05:00.000Z' });
    expect(r.problems).toEqual([]);
    expect(r.nonCanonical).toEqual([]);
    expect(verifyChain(ledgerPrefix(16)).head).toBe(LEDGER_HEADS[16]);
    expect(verifyChain(ledgerPrefix(1)).head).toBe(LEDGER_HEADS[1]);
    expect(r.parsed[0]!.prev).toBe(GENESIS_PREV);
  });
  it('F4-A03: every recomputed hash equals ledger.sample.hashes.txt', () => {
    const refLines = readFixture('fleet', 'ledger.sample.hashes.txt').trim().split('\n');
    // the last line of the reference file is `fleetJsonSha256 <hash>` (the hash of fleet.json), not an entry
    expect(refLines.pop()).toBe('fleetJsonSha256 ' + FLEET_JSON_SHA256);
    const ref = refLines.map((l) => l.split(' '));
    const r = verifyChain(ledgerText);
    expect(ref).toHaveLength(19);
    ref.forEach(([seq, event, service, hash], i) => {
      expect(Number(seq)).toBe(i + 1);
      expect(r.hashes[i]).toBe(hash);
      expect(r.parsed[i]!.event).toBe(event);
      expect(r.parsed[i]!.service ?? '-').toBe(service === '-' ? '-' : service);
    });
  });
  it('the memory journal verifies (F5-A01 head) and its hashes equal journal.hashes.txt', () => {
    const r = verifyChain(journalText);
    expect(r.ok).toBe(true);
    expect(r.entries).toBe(7);
    expect(r.head).toBe(JOURNAL_HEAD);
    const ref = readFixture('memory-store', 'journal.hashes.txt').trim().split('\n').map((l) => l.split(' '));
    ref.forEach(([, , hash], i) => expect(r.hashes[i]).toBe(hash));
  });
  it('accepts the input as an array of lines, with or without the empty element a split("\\n") leaves', () => {
    expect(verifyChain(ledgerLines).ok).toBe(true);
    expect(verifyChain(ledgerText.split('\n')).entries).toBe(19);
  });
  it('entryHash and the stored lines: each fixture line is exactly canonicalJson(entry) and its hash is sha256 of the entry without hash', () => {
    for (const l of ledgerLines) {
      const e = JSON.parse(l) as ChainEntry;
      expect(canonicalJson(e)).toBe(l);
      expect(entryHash(e)).toBe(e.hash);
    }
  });
});

describe('verifyChain: negative mutations (each starts from the 19-line file)', () => {
  it('F4-A04: change one byte in line 5 -> CHAIN_BROKEN at seq 5, and nothing after it is reported as verified', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { l[4] = l[4]!.replace('APR-SYN-0002', 'APR-SYN-0003'); }));
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([expect.objectContaining({ code: 'CHAIN_BROKEN', seq: 5, line: 5 })]);
    expect(r.entries).toBe(4);
    expect(r.parsed).toHaveLength(4);
  });
  it('F4-A04b: changing a byte inside the stored hash is also CHAIN_BROKEN', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { l[4] = l[4]!.replace(/"hash":"./, (m) => m.slice(0, -1) + (m.endsWith('0') ? '1' : '0')); }));
    expect(codes(r)).toEqual(['CHAIN_BROKEN']);
  });
  it('F4-A05: delete line 7 -> SEQ_GAP at the entry after the gap', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { l.splice(6, 1); }));
    expect(r.problems).toEqual([expect.objectContaining({ code: 'SEQ_GAP', seq: 8, line: 7 })]);
    expect(r.problems[0]!.detail).toBe('expected seq 7, found 8');
  });
  it('F4-A06: swap lines 8 and 9 -> SEQ_GAP at line 8', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { [l[7], l[8]] = [l[8]!, l[7]!]; }));
    expect(r.problems[0]).toMatchObject({ code: 'SEQ_GAP', line: 8, seq: 9 });
  });
  it('F4-A07: append a line with a wrong prev -> PREV_MISMATCH (even when its own hash was recomputed)', () => {
    const next = { v: 1, seq: 20, ts: '2026-11-10T10:00:00.000Z', actor: 'a', event: 'x', data: {}, prev: '1'.repeat(64) };
    const forged = canonicalJson({ ...next, hash: entryHash(next as unknown as ChainEntry) });
    const r = verifyChain(mutate(ledgerLines, (l) => { l.push(forged); }));
    expect(r.problems).toEqual([expect.objectContaining({ code: 'PREV_MISMATCH', seq: 20, line: 20 })]);
    expect(r.entries).toBe(19);
  });
  it('an appended line with the right prev but a hash that does not match its content -> CHAIN_BROKEN', () => {
    const next = { v: 1, seq: 20, ts: '2026-11-10T10:00:00.000Z', actor: 'a', event: 'x', data: {}, prev: LEDGER_HEADS[19], hash: 'f'.repeat(64) };
    const r = verifyChain(mutate(ledgerLines, (l) => { l.push(canonicalJson(next)); }));
    expect(codes(r)).toEqual(['CHAIN_BROKEN']);
  });
  it('F4-A08: head -n 17 is a valid prefix; --anchor of the L19 head -> ANCHOR_MISMATCH, the L16 head -> ok', () => {
    const t = ledgerPrefix(17);
    expect(verifyChain(t).ok).toBe(true);
    const bad = verifyChain(t, { anchor: LEDGER_HEADS[19] });
    expect(bad.ok).toBe(false);
    expect(codes(bad)).toEqual(['ANCHOR_MISMATCH']);
    expect(bad.entries).toBe(17);
    expect(bad.anchor).toEqual({ value: LEDGER_HEADS[19], found: false, seq: null });
    const good = verifyChain(t, { anchor: LEDGER_HEADS[16] });
    expect(good.ok).toBe(true);
    expect(good.anchor).toEqual({ value: LEDGER_HEADS[16], found: true, seq: 16 });
  });
  it('the anchor may be the head, is case-insensitive, and an anchor that is not 64 hex is a usage error', () => {
    expect(verifyChain(ledgerText, { anchor: LEDGER_HEADS[19].toUpperCase() }).ok).toBe(true);
    expect(() => verifyChain(ledgerText, { anchor: 'abc' })).toThrow(/anchor must be/);
  });
  it('an anchor missing from a broken chain adds ANCHOR_MISMATCH after the chain problem', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { l[4] = l[4]!.replace('APR-SYN-0002', 'APR-SYN-0003'); }), { anchor: LEDGER_HEADS[19] });
    expect(codes(r)).toEqual(['CHAIN_BROKEN', 'ANCHOR_MISMATCH']);
  });
  it('F4-A09: a CRLF copy verifies, the hash covers parsed content', () => {
    const r = verifyChain(toCrlf(ledgerText));
    expect(r.ok).toBe(true);
    expect(r.head).toBe(LEDGER_HEADS[19]);
    expect(verifyChain(toCrlf(journalText)).head).toBe(JOURNAL_HEAD);
  });
  it('F4-A10 / F5-A39: a BOM at the start -> LEDGER_FORMAT (string and array input)', () => {
    expect(verifyChain(withBom(ledgerText)).problems).toEqual([expect.objectContaining({ code: 'LEDGER_FORMAT', line: 1 })]);
    expect(codes(verifyChain(withBom(journalText)))).toEqual(['LEDGER_FORMAT']);
    expect(codes(verifyChain(withBom(ledgerText).split('\n')))).toEqual(['LEDGER_FORMAT']);
    // a BOM read through a Buffer is U+FEFF in the decoded text
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), readFileSync(fixturePath('fleet', 'ledger.sample.jsonl'))]);
    expect(codes(verifyChain(bytes.toString('utf8')))).toEqual(['LEDGER_FORMAT']);
  });
  it('F4-A11: empty input -> LEDGER_EMPTY (empty string, one newline, no lines)', () => {
    for (const t of ['', '\n', '\r\n']) expect(codes(verifyChain(t)), JSON.stringify(t)).toEqual(['LEDGER_EMPTY']);
    expect(codes(verifyChain([]))).toEqual(['LEDGER_EMPTY']);
    expect(codes(verifyChain(['']))).toEqual(['LEDGER_EMPTY']);
    const r = verifyChain('');
    expect(r.ok).toBe(false);
    expect(r.entries).toBe(0);
    expect(r.head).toBeNull();
  });
  it('LEDGER_FORMAT: blank line in the middle, two final newlines, non-JSON, a JSON array, a line over 64 KiB, unknown field, wrong v, bad ts', () => {
    expect(codes(verifyChain(mutate(ledgerLines, (l) => { l.splice(3, 0, ''); })))).toEqual(['LEDGER_FORMAT']);
    expect(codes(verifyChain(ledgerText + '\n'))).toEqual(['LEDGER_FORMAT']);
    expect(codes(verifyChain(mutate(ledgerLines, (l) => { l[2] = 'not json'; })))).toEqual(['LEDGER_FORMAT']);
    expect(codes(verifyChain(mutate(ledgerLines, (l) => { l[2] = '[1]'; })))).toEqual(['LEDGER_FORMAT']);
    expect(codes(verifyChain(mutate(ledgerLines, (l) => { l[2] = ' '.repeat(65 * 1024); })))).toEqual(['LEDGER_FORMAT']);
    const e = JSON.parse(ledgerLines[0]!) as Record<string, unknown>;
    for (const bad of [{ ...e, extra: 1 }, { ...e, v: 2 }, { ...e, ts: '2026-10-01 09:00:00' }, { ...e, seq: '1' }, { ...e, data: [] }, { ...e, hash: 'xyz' }]) {
      expect(codes(verifyChain(canonicalJson(bad) + '\n')), JSON.stringify(Object.keys(bad))).toEqual(['LEDGER_FORMAT']);
    }
  });
  it('details never repeat the offending text', () => {
    const r = verifyChain(mutate(ledgerLines, (l) => { l[2] = `{"v":1,"${FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E}":1}`; }));
    expect(JSON.stringify(r.problems)).not.toContain('FAKE_SECRET');
  });
  it('a valid chain written by another tool (spaces, key order) verifies but is reported as non-canonical', () => {
    const lines = ledgerLines.map((l) => JSON.stringify(JSON.parse(l), null, 0).replace(/,/g, ', '));
    const r = verifyChain(lines.join('\n') + '\n');
    expect(r.ok).toBe(true);
    expect(r.nonCanonical).toHaveLength(19);
  });
  it('a timestamp that goes backwards is a warning (CLOCK_BEHIND), not a chain problem', () => {
    const a = appendEntry(null, { ts: '2026-11-02T00:00:00.000Z', actor: 'a', event: 'e', data: {} });
    const b = appendEntry({ seq: 1, hash: a.entry.hash }, { ts: '2026-11-01T00:00:00.000Z', actor: 'a', event: 'e', data: {} });
    const r = verifyChain(a.line + b.line);
    expect(r.ok).toBe(true);
    expect(r.warnings).toEqual([{ code: 'CLOCK_BEHIND', seq: 2, line: 2 }]);
  });
});

describe('appendEntry', () => {
  it('rebuilds the 19-line sample byte for byte from its entries (seq, prev, hash and line are computed)', () => {
    let head: { seq: number; hash: string; ts: string } | null = null;
    let text = '';
    for (const l of ledgerLines) {
      const e = JSON.parse(l) as ChainEntry;
      const { entry, line } = appendEntry(head, { ts: e.ts, actor: e.actor, event: e.event, ...('service' in e ? { service: e.service } : {}), data: e.data });
      expect(line).toBe(l + '\n');
      expect(entry.hash).toBe(e.hash);
      head = { seq: entry.seq, hash: entry.hash, ts: entry.ts };
      text += line;
    }
    expect(text).toBe(ledgerText);
    expect(head!.hash).toBe(LEDGER_HEADS[19]);
  });
  it('rebuilds the memory journal (entries without a service key)', () => {
    let head: { seq: number; hash: string } | null = null;
    let text = '';
    for (const l of journalText.split('\n').filter(Boolean)) {
      const e = JSON.parse(l) as ChainEntry;
      const r = appendEntry(head, { ts: e.ts, actor: e.actor, event: e.event, data: e.data });
      head = r.entry;
      text += r.line;
    }
    expect(text).toBe(journalText);
  });
  it('the first entry has seq 1 and prev = 64 zeros; hash = sha256 of the canonical entry without hash', () => {
    const { entry, line } = appendEntry(null, { ts: '2026-01-01T00:00:00.000Z', actor: 'a', event: 'e', data: { n: 1 } });
    expect(entry).toMatchObject({ v: 1, seq: 1, prev: '0'.repeat(64) });
    expect('service' in entry).toBe(false);
    expect(entry.hash).toBe(sha256Hex('{"actor":"a","data":{"n":1},"event":"e","prev":"' + '0'.repeat(64) + '","seq":1,"ts":"2026-01-01T00:00:00.000Z","v":1}'));
    expect(line.endsWith('\n')).toBe(true);
    expect(verifyChain(line).ok).toBe(true);
  });
  it('CLOCK_BEHIND for an earlier ts; an equal ts is allowed', () => {
    const head = { seq: 3, hash: 'a'.repeat(64), ts: '2026-01-01T00:00:00.000Z' };
    expect(() => appendEntry(head, { ts: '2025-12-31T23:59:59.999Z', actor: 'a', event: 'e', data: {} })).toThrow(expect.objectContaining({ code: 'CLOCK_BEHIND' }));
    expect(appendEntry(head, { ts: head.ts, actor: 'a', event: 'e', data: {} }).entry.seq).toBe(4);
  });
  it('F4-A12: a data key like token or a 400-character string is LEDGER_FORBIDDEN_CONTENT, naming the field not the value', () => {
    const base = { ts: '2026-01-01T00:00:00.000Z', actor: 'a', event: 'e' };
    for (const data of [{ token: 'x' }, { nested: { Password: 'x' } }, { ok: 1, secretName: 1 }, { apiKey: 1 }, { list: [{ key: 1 }] }]) {
      try { appendEntry(null, { ...base, data }); throw new Error('no throw'); } catch (e) {
        expect(e).toBeInstanceOf(ChainError);
        expect((e as ChainError).code).toBe('LEDGER_FORBIDDEN_CONTENT');
        expect((e as ChainError).field).toMatch(/\{key\}/);
      }
    }
    try { appendEntry(null, { ...base, data: { note: 'x'.repeat(400) } }); throw new Error('no throw'); } catch (e) {
      expect((e as ChainError).code).toBe('LEDGER_FORBIDDEN_CONTENT');
      expect((e as ChainError).field).toBe('data.note');
      expect((e as Error).message).not.toContain('xxxx');
    }
    expect(() => appendEntry(null, { ...base, data: { v: FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E } })).toThrow(expect.objectContaining({ code: 'LEDGER_FORBIDDEN_CONTENT' }));
    expect(() => appendEntry(null, { ...base, data: { url: 'https://u:p@h.invalid/x' } })).toThrow(expect.objectContaining({ code: 'LEDGER_FORBIDDEN_CONTENT' }));
    // a sha256 is fine (standard mode)
    expect(appendEntry(null, { ...base, data: { sha: 'a'.repeat(64) } }).entry.data).toEqual({ sha: 'a'.repeat(64) });
    // the check can be switched off for tests of verify
    expect(appendEntry(null, { ...base, data: { token: 'x' } }, { checkContent: false }).entry.data).toEqual({ token: 'x' });
  });
  it('LEDGER_FORMAT for a bad ts, empty actor or event, non-object data, an undefined value, NaN, and an oversized entry', () => {
    const ok = { ts: '2026-01-01T00:00:00.000Z', actor: 'a', event: 'e', data: {} };
    const f = (over: object): unknown => () => appendEntry(null, { ...ok, ...over } as never);
    for (const over of [{ ts: '2026-01-01T00:00:00Z' }, { ts: '2026-02-30T00:00:00.000Z' }, { actor: '' }, { event: '' }, { data: [] }, { data: null }, { data: { a: undefined } }, { data: { a: NaN } }, { service: 5 }]) {
      expect(f(over), JSON.stringify(over)).toThrow(expect.objectContaining({ code: 'LEDGER_FORMAT' }));
    }
    const big = { arr: Array.from({ length: 400 }, (_, i) => 'x'.repeat(299) + (i % 10)) };
    expect(() => appendEntry(null, { ...ok, data: big })).toThrow(expect.objectContaining({ code: 'LEDGER_FORMAT' }));
  });
  it('a bad head is refused', () => {
    expect(() => appendEntry({ seq: 0, hash: 'a'.repeat(64) }, { ts: '2026-01-01T00:00:00.000Z', actor: 'a', event: 'e', data: {} })).toThrow(/head/);
    expect(() => appendEntry({ seq: 1, hash: 'short' }, { ts: '2026-01-01T00:00:00.000Z', actor: 'a', event: 'e', data: {} })).toThrow(/head/);
  });
  it('a chain grown with appendEntry always verifies (property: 25 entries with nested data)', () => {
    let head: { seq: number; hash: string; ts: string } | null = null;
    let text = '';
    for (let i = 0; i < 25; i++) {
      const r = appendEntry(head, { ts: `2026-03-01T00:00:${String(i).padStart(2, '0')}.000Z`, actor: 'u\u00e9', event: 'x.y', service: i % 2 ? 's' : null, data: { i, nested: { z: [i, { a: 'q"\n' }], a: i % 2 === 0 } } });
      head = { seq: r.entry.seq, hash: r.entry.hash, ts: r.entry.ts };
      text += r.line;
    }
    const v = verifyChain(text);
    expect(v.ok).toBe(true);
    expect(v.entries).toBe(25);
    expect(verifyChain(toCrlf(text)).head).toBe(v.head);
  });
});

describe('helpers', () => {
  it('splitChainText strips CR and the single final newline, keeps blank lines', () => {
    expect(splitChainText('a\r\nb\r\n')).toEqual(['a', 'b']);
    expect(splitChainText('a\n\nb')).toEqual(['a', '', 'b']);
    expect(splitChainText('')).toEqual([]);
  });
  it('isChainTimestamp wants milliseconds and Z and a real date', () => {
    expect(isChainTimestamp('2026-11-28T00:00:00.000Z')).toBe(true);
    for (const t of ['2026-11-28T00:00:00Z', '2026-11-28T00:00:00.000+00:00', '2026-13-01T00:00:00.000Z', '2026-02-29T00:00:00.000Z', 5, null]) expect(isChainTimestamp(t)).toBe(false);
  });
  it('findForbiddenContent returns a path, never a value', () => {
    expect(findForbiddenContent({ a: { b: [1, 'ok'] } })).toBeNull();
    expect(findForbiddenContent({ a: { token: 1 } })).toEqual({ field: 'a.{key}', reason: 'FORBIDDEN_KEY' });
    expect(findForbiddenContent({ a: ['x'.repeat(301)] })).toEqual({ field: 'a[0]', reason: 'STRING_TOO_LONG' });
    expect(findForbiddenContent({ a: ['x'.repeat(300)] })).toBeNull();
    expect(findForbiddenContent({ list: [FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E] })).toEqual({ field: 'list[0]', reason: 'EGRESS' });
  });
  it('the fixture ledger and journal contain no forbidden content (rules apply to them too)', () => {
    for (const t of [ledgerText, journalText]) for (const l of t.split('\n').filter(Boolean)) expect(findForbiddenContent((JSON.parse(l) as ChainEntry).data)).toBeNull();
  });
  it('journalPrefix and ledgerPrefix return valid prefixes', () => {
    expect(verifyChain(journalPrefix(3)).entries).toBe(3);
    expect(() => ledgerPrefix(20)).toThrow();
  });
});
