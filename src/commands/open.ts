import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CommandResult } from '../core/cmd.js';
import { isInside } from '../core/inside.js';
import { redactSecrets } from '../core/egress.js';

export interface OpenOptions {
  projectDir: string;
  target: string;
  json?: boolean;
}

/** Parse `<file>[:<line>[:<column>]]` while preserving Windows drive letters like `C:\...`. */
export function parseOpenTarget(raw: string): { rawPath: string; line: number; validLine: boolean } {
  const trimmed = raw.trim();
  // Match trailing :line or :line:col (only when the prefix is non-empty and not just a drive letter like C:)
  const m = /^(.*?):(\d+)(?::(\d+))?$/.exec(trimmed);
  if (m && m[1].length > 0 && !/^[A-Za-z]$/.test(m[1])) {
    const line = Number(m[2]);
    return { rawPath: m[1], line, validLine: Number.isSafeInteger(line) && line >= 1 };
  }
  return { rawPath: trimmed, line: 1, validLine: true };
}

export function resolveOpenTarget(projectDir: string, target: string): {
  file: string;
  line: number;
  lineCount: number;
  uri: string;
  vscodeUri: string;
} {
  let rootReal: string;
  try {
    rootReal = realpathSync(path.resolve(projectDir));
  } catch {
    throw new Error('open: project folder does not exist');
  }

  const parsed = parseOpenTarget(target);
  if (!parsed.rawPath || !parsed.validLine) {
    throw new Error('open: target must be <file>[:<line>] with a positive line number');
  }

  const normalizedRel = parsed.rawPath.replace(/\\/g, '/');
  const candidate = path.isAbsolute(parsed.rawPath)
    ? path.resolve(parsed.rawPath)
    : path.resolve(rootReal, normalizedRel);

  if (!isInside(rootReal, candidate)) {
    throw new Error('open: refusing target outside projectDir');
  }

  let targetStat;
  try {
    targetStat = lstatSync(candidate);
  } catch {
    throw new Error('open: target file does not exist');
  }
  if (targetStat.isSymbolicLink()) {
    throw new Error('open: refusing symbolic link target');
  }

  const realTarget = realpathSync(candidate);
  if (!isInside(rootReal, realTarget)) {
    throw new Error('open: refusing target whose real path escapes projectDir');
  }
  if (!lstatSync(realTarget).isFile()) {
    throw new Error('open: target is not a regular file');
  }

  const relPosix = path.relative(rootReal, realTarget).split(path.sep).join('/');
  const text = readFileSync(realTarget, 'utf8');
  const lineCount = text.length === 0 ? 1 : text.split('\n').length;
  const clampedLine = Math.min(parsed.line, Math.max(1, lineCount));

  const uri = `${pathToFileURL(realTarget).href}#L${clampedLine}`;
  const vscodeUri = `vscode://file/${realTarget.split(path.sep).join('/')}#${clampedLine}`;
  return { file: relPosix, line: clampedLine, lineCount, uri, vscodeUri };
}

export function runOpenCommand(opts: OpenOptions): CommandResult {
  try {
    const info = resolveOpenTarget(opts.projectDir, opts.target);
    if (opts.json) {
      return { exitCode: 0, stdout: info, summary: {} };
    }
    return {
      exitCode: 0,
      stdoutText: redactSecrets(`${info.file}:${info.line}\n${info.uri}\n`),
      summary: {},
    };
  } catch (e) {
    return {
      exitCode: 2,
      stderr: [redactSecrets(e instanceof Error ? e.message : String(e))],
      summary: {},
    };
  }
}
