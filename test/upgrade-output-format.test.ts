import os from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { renderScreen, useColor, wrap, type ScreenItem } from '../src/upgrade/render.js';
import { upgrade } from './upgrade-cli.js';
import { cleanRepo, cleanup, fakeProvider, fakeValidate, fixtureRepo, tmp } from './upgrade-fakes.js';

afterEach(cleanup);

const docker = fakeProvider({ 18: 'docker', 20: 'docker', 22: 'docker', 24: 'docker' });
const full = { apply: true, execute: true, commit: true, yes: true } as const;
const ESC = String.fromCharCode(27);
const T = os.tmpdir().replace(/\\/g, '/');
const T_RAW = os.tmpdir();
const T_ESC = T_RAW.replace(/\\/g, '\\\\');
/** A line that holds a scratch path cannot be cut: a path is never split. Everything else must fit. */
const wide = (text: string): string[] => text.split('\n').filter((l) => l.length > 80 && !l.includes(T) && !l.includes(T_RAW) && !l.includes(T_ESC) && !l.includes('/var/') && !l.includes('/tmp/'));

async function screens(): Promise<Array<[string, string]>> {
  const out: Array<[string, string]> = [];
  const run = async (name: string, args: Record<string, unknown>, ports: Record<string, unknown>, repo: () => string): Promise<void> => {
    out.push([name, (await upgrade({ project: repo(), out: tmp('nxu-ev-'), ...args } as never, ports as never)).text]);
  };
  await run('dry run', { from: 18 }, {}, () => fixtureRepo('service-node18'));
  await run('green', { ...full, bumpRuntime: true }, { provider: docker, validate: fakeValidate(() => ({})) }, () => cleanRepo(22));
  await run('red', { ...full, from: 18, hops: 'all' }, { provider: docker, validate: fakeValidate((n) => (n === 22 ? { test: 'failed' } : {})) }, () => fixtureRepo('service-node18'));
  await run('amber', { ...full }, { provider: fakeProvider({}), validate: fakeValidate(() => ({})) }, () => cleanRepo(22));
  await run('refused', {}, {}, () => cleanRepo(12));
  return out;
}

describe('text output: at most 80 columns, ASCII only', () => {
  it('every screen fits in 80 columns (a scratch path is the only thing allowed to run over)', async () => {
    for (const [name, text] of await screens()) expect(wide(text), name).toEqual([]);
  });
  it('every screen is plain ASCII', async () => {
    for (const [name, text] of await screens()) expect(/[^\x09\x0a\x20-\x7e]/.test(text), name).toBe(false);
  });
  it('--ascii replaces anything else, such as an accented folder name, with ?', async () => {
    const dir = cleanRepo(22);
    const { renameSync } = await import('node:fs');
    const path = await import('node:path');
    const nice = path.join(path.dirname(dir), 'serv\u00edce');
    renameSync(dir, nice);
    const r = await upgrade({ project: nice, out: tmp('nxu-ev-'), ascii: true });
    expect(/[^\x09\x0a\x20-\x7e]/.test(r.text)).toBe(false);
    expect(r.text).toContain('serv?ce');
  });
  it('no line ends in spaces and the text ends with one newline', async () => {
    for (const [name, text] of await screens()) {
      expect(text.split('\n').filter((l) => /\s$/.test(l)), name).toEqual([]);
      expect(text.endsWith('\n') && !text.endsWith('\n\n'), name).toBe(true);
    }
  });
  it('the stage lines keep the column layout', async () => {
    const [, dry] = (await screens())[0]!;
    const stage = dry.split('\n').find((l) => l.includes('Understand'))!;
    expect(stage).toMatch(/^ {2}1 of 8 {2}Understand {2}OK {7}\S/);
  });
  it('a refusal is a sentence, a Why line and a Next: line', async () => {
    const [, text] = (await screens())[4]!;
    expect(text).toMatch(/Result: REFUSED\./);
    expect(text).toMatch(/\nWhy: /);
    expect(text).toMatch(/\nNext: /);
  });
});

describe('--accessible', () => {
  it('has no rule lines, no column layout, and the status comes first', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), ...full, bumpRuntime: true, accessible: true }, { provider: docker, validate: fakeValidate(() => ({})) });
    expect(r.text).not.toMatch(/={10}/);
    expect(r.text).not.toMatch(/ {3,}\S/);
    const stageLines = r.text.split('\n').filter((l) => /^(OK|WARN|FAIL|NOT RUN|SKIPPED) /.test(l));
    expect(stageLines.length).toBeGreaterThanOrEqual(5);
    expect(r.text).toMatch(/GREEN/);
  });
  it('is still ASCII', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), accessible: true });
    expect(/[^\x09\x0a\x20-\x7e]/.test(r.text)).toBe(false);
  });
});

describe('colour rules (UX 06 section 3)', () => {
  const env = (e: Record<string, string>) => ({ HOME: '/nobody', ...e });
  const red = async (extra: Record<string, unknown>, e: Record<string, string> = {}, tty = true) =>
    (await upgrade({ project: fixtureRepo('service-node18'), out: tmp('nxu-ev-'), ...full, from: 18, hops: 'all', ...extra } as never, { stdoutIsTTY: tty, env: env(e), provider: docker, validate: fakeValidate((n) => (n === 22 ? { test: 'failed' } : {})) })).text;

  it('colour on a terminal: only FAIL and RED are painted (bold red), never OK or GREEN', async () => {
    const text = await red({});
    expect(text).toContain(`${ESC}[1;31mFAIL${ESC}[0m`);
    expect(text).not.toMatch(new RegExp(`${ESC}\\[[0-9;]*mOK`));
  });
  it('a pipe gets no colour', async () => expect(await red({}, {}, false)).not.toContain(ESC));
  it('NO_COLOR set to anything non-empty turns colour off', async () => expect(await red({}, { NO_COLOR: '1' })).not.toContain(ESC));
  it('an empty NO_COLOR does not', async () => expect(await red({}, { NO_COLOR: '' })).toContain(ESC));
  it('TERM=dumb turns colour off', async () => expect(await red({}, { TERM: 'dumb' })).not.toContain(ESC));
  it('--color never beats a terminal; --color always beats a pipe', async () => {
    expect(await red({ color: 'never' })).not.toContain(ESC);
    expect(await red({ color: 'always' }, {}, false)).toContain(ESC);
  });
  it('--accessible never paints', async () => expect(await red({ accessible: true })).not.toContain(ESC));
  it('NEXUS_ACCESSIBLE=1 and TERM=dumb give the plain layout with no rule lines', async () => {
    expect(await red({}, { NEXUS_ACCESSIBLE: '1' })).not.toMatch(/={10}/);
    const dumb = await red({}, { TERM: 'dumb' });
    expect(dumb).not.toMatch(/={10}/);
    expect(dumb).toMatch(/^FAIL /m);
  });
  it('useColor table', () => {
    const base = { color: 'auto' as const, isTTY: true, env: {}, accessible: false };
    expect(useColor(base)).toBe(true);
    expect(useColor({ ...base, isTTY: false })).toBe(false);
    expect(useColor({ ...base, env: { NO_COLOR: 'x' } })).toBe(false);
    expect(useColor({ ...base, env: { TERM: 'dumb' } })).toBe(false);
    expect(useColor({ ...base, color: 'always', isTTY: false })).toBe(true);
    expect(useColor({ ...base, color: 'always', env: { NO_COLOR: '1' } })).toBe(true); // the flag is explicit (no-color.org allows it)
    expect(useColor({ ...base, color: 'never' })).toBe(false);
    expect(useColor({ ...base, accessible: true })).toBe(false);
  });
});

describe('renderer pieces', () => {
  it('wrap never splits a long word and honours the hang', () => {
    expect(wrap('aaa bbb ccc', 7, '', '  ')).toEqual(['aaa bbb', '  ccc']);
    expect(wrap('x /very/long/path/that/does/not/fit y', 10, '', '')).toEqual(['x', '/very/long/path/that/does/not/fit', 'y']);
  });
  it('a stage detail wraps at the detail column so no line passes 78', () => {
    const items: ScreenItem[] = [{ k: 'stage', label: '1 of 8', name: 'Understand', status: 'OK', detail: 'word '.repeat(40) }];
    const text = renderScreen(items, { accessible: false, ascii: true, color: false });
    for (const l of text.split('\n')) expect(l.length).toBeLessThanOrEqual(78);
  });
  it('the title carries the dry-run mark at the right', () => {
    const text = renderScreen([{ k: 'title', text: 'NEXUS upgrade: svc, Node 18 to 24', right: '(dry run)' }], { accessible: false, ascii: false, color: false });
    expect(text.split('\n')[0]!.endsWith('(dry run)')).toBe(true);
    expect(text.split('\n')[0]!.length).toBeLessThanOrEqual(80);
  });
});

describe('--format vscode', () => {
  it('is handed the envelope when the renderer exists; falls back to the text screen when it does not', async () => {
    let seen: unknown;
    const a = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), format: 'vscode' }, { renderVscode: (e) => { seen = e; return 'VSCODE\n'; } });
    expect(a.result.stdoutText).toBe('VSCODE\n');
    expect((seen as { schema: string }).schema).toBe('nexus.upgrade/1');
    const b = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), format: 'vscode' }, { renderVscode: undefined });
    expect(b.result.stdoutText).toContain('NEXUS upgrade');
  });
  it('--verbose lists the calls of each stage', async () => {
    const r = await upgrade({ project: cleanRepo(22), out: tmp('nxu-ev-'), verbose: true });
    expect(r.text).toContain('calls');
  });
});
