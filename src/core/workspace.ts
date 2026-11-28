/**
 * nexus.workspace.json: tool settings shared by all services in one folder (T55, UX design 08 section 8).
 * OWNER: the UX-misc worker; the upgrade worker copies this file. Stable exports: WorkspaceSchema, type Workspace, loadWorkspace,
 * parseWorkspace, stripBom, WORKSPACE_FILE, WORKSPACE_SCHEMA_ID, MAX_LEVELS_UP.
 *
 * Rules: located by walking up from a start folder, the start folder first, then at most 3 parents; strict schema (unknown fields are
 * refused); no secret fields exist, so a key such as token, password, secret, auth or credential, or a URL with credentials, is refused
 * with NX-E110; a leading BOM is stripped before parsing; UTF-16 is refused with NX-E501. Only the file named nexus.workspace.json is read.
 * The only thing read is that file. Never reads .env, .npmrc or tokens.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { NexusRefusal } from './error-catalogue.js';

export const WORKSPACE_FILE = 'nexus.workspace.json';
export const WORKSPACE_SCHEMA_ID = 'nexus.workspace/1' as const;
export const MAX_LEVELS_UP = 3;

/** Key names that look like secrets. A match anywhere in the document refuses it. */
const SECRET_KEY = /(token|passw(or)?d|passwd|secret|credential|apikey|api_key|api-key|private.?key|bearer|(^|[^a-z])auth)/i;

/** A host name only: no scheme, no path, no port, no credentials. */
const HostName = z.string().min(1).max(253).regex(/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, 'a host name only (no scheme, path, port or credentials)');
const PathText = z.string().min(1).max(260).refine((s) => !s.includes('\0'), 'no control characters').refine((s) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(s), 'a folder or file path, not a URL');

export const WorkspaceSchema = z.object({
  schema: z.literal(WORKSPACE_SCHEMA_ID),
  evidenceRoot: PathText.optional(),
  tempRoot: PathText.optional(),
  provider: z.enum(['auto', 'docker', 'path', 'none']).optional(),
  nodeBins: z.record(z.string().regex(/^\d{1,2}$/, 'a Node major such as 18'), PathText).optional(),
  leapHost: HostName.optional(),
}).strict();

export type Workspace = z.infer<typeof WorkspaceSchema>;

export interface LoadedWorkspace {
  /** Native path of the file that was read. */
  file: string;
  /** Folder that holds it. */
  dir: string;
  workspace: Workspace;
  /** True when the folder also holds a package.json: a workspace file should live in the folder ABOVE the services. Callers may warn. */
  insideProject: boolean;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function findSecretKey(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const v of value) { const f = findSecretKey(v, depth + 1); if (f) return f; }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(k)) return k;
    const f = findSecretKey(v, depth + 1);
    if (f) return f;
  }
  return null;
}

function hasCredentialUrl(value: unknown, depth = 0): boolean {
  if (depth > 6) return false;
  if (typeof value === 'string') return /^[a-z][a-z0-9+.-]*:\/\/[^/\s]*@/i.test(value);
  if (Array.isArray(value)) return value.some((v) => hasCredentialUrl(v, depth + 1));
  if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>).some((v) => hasCredentialUrl(v, depth + 1));
  return false;
}

/** Parse and validate the text of a workspace file. Throws NexusRefusal NX-E110 (never echoes a value). */
export function parseWorkspace(text: string): Workspace {
  let raw: unknown;
  try { raw = JSON.parse(stripBom(text)); } catch { throw new NexusRefusal('NX-E110', 'nexus.workspace.json is not valid JSON.', 'Fix the file, or delete it and run nexus init again.'); }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new NexusRefusal('NX-E110', 'nexus.workspace.json must be a JSON object.');
  const secret = findSecretKey(raw);
  if (secret !== null) throw new NexusRefusal('NX-E110', `nexus.workspace.json has a key that looks like a secret ("${secret.slice(0, 40)}"). This file never holds secrets.`, 'Remove that key. NEXUS reads no tokens and no passwords.');
  if (hasCredentialUrl(raw)) throw new NexusRefusal('NX-E110', 'nexus.workspace.json holds a URL with credentials. This file never holds secrets.', 'Remove it. Use a host name only.');
  const parsed = WorkspaceSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first && first.path.length > 0 ? first.path.map(String).join('.') : 'the file';
    throw new NexusRefusal('NX-E110', `nexus.workspace.json is not valid at ${where}: ${first?.message ?? 'invalid'}.`, 'Fix that field, or delete the file and run nexus init again.');
  }
  return parsed.data;
}

/** Read bytes of a file, refusing UTF-16 (PowerShell 5.1 writes it with the > operator). */
export function readWorkspaceText(file: string): string {
  const buf = readFileSync(file);
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) {
    throw new NexusRefusal('NX-E501', 'nexus.workspace.json is UTF-16 text.', 'Let NEXUS write the file: delete it and run nexus init again. Do not save it with the > operator.');
  }
  return buf.toString('utf8');
}

/** Walk up from startDir (the folder itself, then at most MAX_LEVELS_UP parents). Returns null when no file exists. Throws NexusRefusal when one exists and is invalid. */
export function loadWorkspace(startDir: string): LoadedWorkspace | null {
  let dir = path.resolve(startDir);
  for (let level = 0; level <= MAX_LEVELS_UP; level++) {
    const file = path.join(dir, WORKSPACE_FILE);
    if (existsSync(file) && statSync(file).isFile()) {
      const workspace = parseWorkspace(readWorkspaceText(file));
      return { file, dir, workspace, insideProject: existsSync(path.join(dir, 'package.json')) };
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
