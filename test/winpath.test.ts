/** T56: Windows and VDI path hygiene helpers (UX design 06 section 1). Windows strings, tested on any OS. */
import { describe, it, expect } from 'vitest';
import {
  EVIDENCE_REL_RESERVE, WIN_PATH_BUDGET, classifyProjectPathLength, driveLetter, hasReservedSegment, isReservedName, isUncPath, lastSegment, samePath,
  safeFolderName, toJsonPath, toNative, toPosix, uncParts, upperDrive, winPathFindings,
} from '../src/core/winpath.js';

describe('winpath (T56)', () => {
  it('UNC detection: share paths yes; drive, device and relative paths no', () => {
    expect(isUncPath('\\\\server\\share\\svc')).toBe(true);
    expect(isUncPath('//server/share/svc')).toBe(true);
    expect(isUncPath('\\\\?\\UNC\\server\\share\\svc')).toBe(true);
    expect(isUncPath('\\\\?\\C:\\w\\x')).toBe(false);
    expect(isUncPath('\\\\.\\COM1')).toBe(false);
    expect(isUncPath('C:\\w\\x')).toBe(false);
    expect(isUncPath('/home/u')).toBe(false);
    expect(isUncPath('src\\a.js')).toBe(false);
    expect(isUncPath('\\\\')).toBe(false);
    expect(uncParts('\\\\srv\\sh\\a\\b')).toEqual({ server: 'srv', share: 'sh' });
    expect(uncParts('\\\\?\\UNC\\srv\\sh')).toEqual({ server: 'srv', share: 'sh' });
    expect(uncParts('C:\\x')).toBeNull();
  });
  it('drive letters are found and printed upper-case', () => {
    expect(driveLetter('c:\\w')).toBe('C:');
    expect(driveLetter('C:/w')).toBe('C:');
    expect(driveLetter('\\\\?\\d:\\x')).toBe('D:');
    expect(driveLetter('C:')).toBe('C:');
    expect(driveLetter('/x')).toBeNull();
    expect(driveLetter('1:\\x')).toBeNull();
    expect(upperDrive('c:\\w\\x')).toBe('C:\\w\\x');
    expect(upperDrive('/c:/x')).toBe('/c:/x');
  });
  it('forward-slash normalisation for output, native form for people', () => {
    expect(toPosix('C:\\w\\evidence\\a b')).toBe('C:/w/evidence/a b');
    expect(toJsonPath('c:\\w\\x')).toBe('C:/w/x');
    expect(toNative('C:/w/x', 'win32')).toBe('C:\\w\\x');
    expect(toNative('C:/w/x', 'linux')).toBe('C:/w/x');
    expect(toPosix('\\\\srv\\sh\\a')).toBe('//srv/sh/a');
  });
  it('same path: case and separators are ignored on win32 only, a trailing separator never matters', () => {
    expect(samePath('C:\\W\\Evidence\\', 'c:/w/evidence', 'win32')).toBe(true);
    expect(samePath('C:\\W\\Evidence', 'c:/w/evidence', 'linux')).toBe(false);
    expect(samePath('/a/b/', '/a/b', 'linux')).toBe(true);
    expect(samePath('/a/b', '/a/c', 'linux')).toBe(false);
    expect(samePath('/', '/', 'linux')).toBe(true);
  });
  it('path length classes: ok, long (warn), too-long (refuse unless long paths are on)', () => {
    const p = (n: number): string => 'C:\\' + 'a'.repeat(n - 3);
    expect(classifyProjectPathLength(p(WIN_PATH_BUDGET - EVIDENCE_REL_RESERVE), { longPathsEnabled: false })).toBe('ok');
    expect(classifyProjectPathLength(p(WIN_PATH_BUDGET - EVIDENCE_REL_RESERVE + 1), { longPathsEnabled: false })).toBe('long');
    expect(classifyProjectPathLength(p(WIN_PATH_BUDGET), { longPathsEnabled: false })).toBe('long');
    expect(classifyProjectPathLength(p(WIN_PATH_BUDGET + 1), { longPathsEnabled: false })).toBe('too-long');
    expect(classifyProjectPathLength(p(WIN_PATH_BUDGET + 1), { longPathsEnabled: true })).toBe('long');
    expect(WIN_PATH_BUDGET).toBe(240);
  });
  it('reserved device names, with or without an extension, any case', () => {
    for (const n of ['CON', 'con', 'PRN', 'AUX', 'NUL', 'COM1', 'com9', 'LPT1', 'lpt9', 'nul.txt', 'COM1.log', 'aux.']) expect(isReservedName(n), n).toBe(true);
    for (const n of ['COM0', 'COM10', 'console', 'conx', 'a.con', 'payments', 'LPT']) expect(isReservedName(n), n).toBe(false);
    expect(hasReservedSegment('C:\\w\\projects\\nul\\x')).toBe(true);
    expect(hasReservedSegment('C:\\w\\projects\\ok\\x')).toBe(false);
    expect(hasReservedSegment('src/aux.js')).toBe(true);
  });
  it('safeFolderName follows 06: replace, trim, reserved suffix, cap 64, never empty', () => {
    expect(safeFolderName('payments-api')).toBe('payments-api');
    expect(safeFolderName('@bank/payments api')).toBe('_bank_payments_api');
    expect(safeFolderName('..hidden. ')).toBe('hidden');
    expect(safeFolderName('CON')).toBe('CON_');
    expect(safeFolderName('com1')).toBe('com1_');
    expect(safeFolderName('x'.repeat(100))).toHaveLength(64);
    expect(safeFolderName('...')).toBe('_');
    expect(safeFolderName('')).toBe('_');
    expect(safeFolderName('\u00fc ser')).toBe('__ser');
  });
  it('lastSegment reads either separator style', () => {
    expect(lastSegment('C:\\w\\projects\\payments-api\\')).toBe('payments-api');
    expect(lastSegment('/a/b/c')).toBe('c');
  });
  it('winPathFindings: UNC refuses, long warns or refuses, a network drive warns; a short local path is clean', () => {
    const f = (p: string, o: Partial<{ platform: string; longPathsEnabled: boolean; driveKind: 'local' | 'network' | 'unknown' }> = {}) => winPathFindings(p, { platform: 'win32', longPathsEnabled: false, ...o }).map((x) => x.code);
    expect(f('\\\\srv\\sh\\svc')).toEqual(['NX-E108']);
    expect(f('C:\\w\\projects\\svc')).toEqual([]);
    expect(f('C:\\' + 'a'.repeat(200))).toEqual(['NX-W305']);
    expect(f('C:\\' + 'a'.repeat(250))).toEqual(['NX-E109']);
    expect(f('C:\\' + 'a'.repeat(250), { longPathsEnabled: true })).toEqual(['NX-W305']);
    expect(f('Z:\\svc', { driveKind: 'network' })).toEqual(['NX-W304']);
    expect(winPathFindings('/home/u/svc', { platform: 'linux', longPathsEnabled: false })).toEqual([]);
    expect(winPathFindings('/' + 'a'.repeat(300), { platform: 'linux', longPathsEnabled: false })).toEqual([]);
  });
});
