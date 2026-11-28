import { isMap, isScalar, isSeq, parseDocument, type Node as YamlNode, type Scalar } from 'yaml';
import { lineOfOffset, lineStarts, type TextEdit } from './edit.js';
import { resolveDeclared } from './node-version.js';
import { TARGET_MAJOR } from './target.js';

/**
 * The opt-in "runtime config" recipe (T29): move the Node.js version declared in project files to 24.
 * Pure: it reads text and returns edits. The command in src/commands/bump-runtime.ts does the file work and the safety checks.
 *
 * What is rewritten (SAFE) is deliberately narrow: a plain literal that names a Node major below the target.
 *  - Dockerfile  FROM node:<major>[-slim|-alpine|-bookworm|-bookworm-slim]   (official image name only; never a digest, a variable or another image)
 *  - .nvmrc, .node-version, .tool-versions (nodejs/node)   a major-only literal
 *  - package.json engines.node   >=N, N, N.x, ^N
 *  - GitHub Actions  actions/setup-node  with.node-version   a major-only literal
 * An exact version (18.19.0) is rewritten only when the operator names the approved 24.x.y with --pin; otherwise it is REVIEW,
 * because NEXUS cannot know which 24.x release the bank has approved. Everything else that names a Node below 24 is REVIEW and left unchanged.
 */
export const RUNTIME_TARGET = TARGET_MAJOR;

export type RuntimeFileKind = 'dockerfile' | 'node-version-file' | 'tool-versions' | 'package-json' | 'workflow';
export const RUNTIME_GLOB = [
  '**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile',
  '**/.nvmrc', '**/.node-version', '**/.n-node-version', '**/.tool-versions',
  '**/.mise.toml', '**/mise.toml',
  '**/package.json', '**/.github/workflows/*.yml', '**/.github/workflows/*.yaml',
];
export const RUNTIME_IGNORE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.git/**'];

export interface RuntimeSite {
  kind: RuntimeFileKind;
  startLine: number;
  endLine: number;
  confidence: 'SAFE' | 'REVIEW';
  /** Short machine reason, never source text. */
  reason: string;
  edits: TextEdit[];
}
export interface RuntimeAnalysis { sites: RuntimeSite[]; notes: string[] }

export const NOTE_IMAGE = 'A Docker base image changes with the Node major: alpine images use musl libc, the other images use glibc. Rebuild native modules and run the tests inside the new image. The tag was not checked against a registry (NEXUS makes no network calls): run "docker pull" for each changed tag.';
export const NOTE_PIN = 'Exact versions were left for review: pass --pin <24.x.y> to set the release your organisation has approved.';
export const NOTE_NOT_HANDLED = 'Some runtime or toolchain selectors (Jenkinsfile, GitLab CI, Kubernetes/Helm, docker-compose, packageManager pnpm/yarn pins, or shell scripts) are not edited by bump-runtime; see notHandled and update them manually.';

export function runtimeFileKind(rel: string): RuntimeFileKind | null {
  const p = rel.replace(/\\/g, '/');
  const base = p.slice(p.lastIndexOf('/') + 1);
  const lower = base.toLowerCase();
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || lower.endsWith('.dockerfile')) return 'dockerfile';
  if (base === '.nvmrc' || base === '.node-version' || base === '.n-node-version') return 'node-version-file';
  if (base === '.tool-versions' || base === '.mise.toml' || base === 'mise.toml') return 'tool-versions';
  if (base === 'package.json') return 'package-json';
  if (/(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(p)) return 'workflow';
  return null;
}

interface Ctx { text: string; starts: number[]; sites: RuntimeSite[]; pin: string | undefined; kind: RuntimeFileKind; sawExact: boolean; sawImage: boolean }

function site(c: Ctx, from: number, to: number, confidence: 'SAFE' | 'REVIEW', reason: string, edits: TextEdit[] = []): void {
  c.sites.push({ kind: c.kind, startLine: lineOfOffset(c.starts, from), endLine: lineOfOffset(c.starts, Math.max(from, to - 1)), confidence, reason, edits });
}

/**
 * Decide how a version literal "v?N(.n(.n))" moves to the target (T29, shared with the T36 config recipes so both make the same decision).
 * A major-only or x-range literal becomes the target major; an exact version becomes `pin` only when the operator supplied one, else it is a REVIEW.
 * null: nothing to do (already at or above the target, or not a version literal). Pure.
 */
export function planVersionLiteral(version: string, pin: string | null | undefined, target: number = RUNTIME_TARGET): { replacement: string } | { review: 'exact-version-pin' } | null {
  const m = /^(v?)(\d+)((?:\.(?:\d+|x)){0,2})$/.exec(version);
  if (!m) return null;
  const major = Number(m[2]);
  if (major >= target) return null;
  const rest = m[3]!;
  if (rest === '' || /^(\.x)+$/.test(rest)) return { replacement: `${m[1]}${target}${rest}` };
  if (pin) return { replacement: `${m[1]}${pin}` };
  return { review: 'exact-version-pin' };
}

function plan(version: string, c: Ctx): { replacement: string } | { review: string } | null {
  const p = planVersionLiteral(version, c.pin);
  if (p && 'review' in p) c.sawExact = true;
  return p;
}

function scanDockerfile(c: Ctx): void {
  let offset = 0;
  for (const line of c.text.split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const m = /^(\s*FROM\s+(?:--\S+\s+)*)(\S+)/i.exec(line);
    if (!m) continue;
    const ref = m[2]!;
    const refStart = lineStart + m[1]!.length;
    const at = ref.indexOf('@');
    const nameAndTag = at >= 0 ? ref.slice(0, at) : ref;
    const colon = nameAndTag.lastIndexOf(':');
    const name = colon >= 0 && !nameAndTag.slice(colon).includes('/') ? nameAndTag.slice(0, colon) : nameAndTag;
    const lastSegment = name.slice(name.lastIndexOf('/') + 1);
    if (lastSegment !== 'node') continue; // another image, or a lookalike such as nodejs
    const isOfficial = /^(docker\.io\/)?(library\/)?node$/.test(name);
    const tag = colon >= 0 && name.length === colon ? nameAndTag.slice(colon + 1) : '';
    const refEnd = refStart + ref.length;
    if (!isOfficial) {
      if (tag === '') continue;
      const privMatch = /^(\d+)/.exec(tag);
      if (privMatch && Number(privMatch[1]) >= RUNTIME_TARGET && at < 0 && !/\$/.test(tag)) continue;
      c.sawImage = true;
      site(c, refStart, refEnd, 'REVIEW', 'private-registry-image');
      continue;
    }
    if (tag === '') continue; // untagged or digest-only: nothing literal to move
    if (/\$/.test(tag)) { c.sawImage = true; site(c, refStart, refEnd, 'REVIEW', 'variable-tag'); continue; }
    const t = /^(\d+)((?:\.\d+){0,2})(-[A-Za-z0-9._-]+)?$/.exec(tag);
    if (!t) continue; // lts, latest, current: not a literal major
    if (Number(t[1]) >= RUNTIME_TARGET) continue;
    c.sawImage = true;
    if (at >= 0) { site(c, refStart, refEnd, 'REVIEW', 'digest-pinned'); continue; }
    const suffix = t[3] ?? '';
    if (!['', '-slim', '-alpine', '-bookworm', '-bookworm-slim'].includes(suffix)) { site(c, refStart, refEnd, 'REVIEW', 'os-specific-tag'); continue; }
    const p = plan(t[1]! + t[2]!, c);
    const tagStart = refStart + colon + 1;
    if (p && 'review' in p) { site(c, refStart, refEnd, 'REVIEW', p.review); continue; }
    if (p) site(c, tagStart, tagStart + t[1]!.length + t[2]!.length, 'SAFE', suffix.includes('alpine') ? 'image-tag-alpine' : 'image-tag', [{ start: tagStart, end: tagStart + t[1]!.length + t[2]!.length, text: p.replacement }]);
  }
}

function scanNodeVersionFile(c: Ctx): void {
  let offset = 0;
  for (const line of c.text.split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const m = /^(\s*)(\S+)\s*$/.exec(line.replace(/\r$/, ''));
    if (!m) continue;
    const start = lineStart + m[1]!.length;
    const end = start + m[2]!.length;
    reviewOrRewrite(c, m[2]!, start, end, 'version-file');
    return; // only the first significant line counts
  }
}

function scanToolVersions(c: Ctx): void {
  let offset = 0;
  for (const line of c.text.split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const m = /^(\s*(?:nodejs|node)\s+)(\S+)\s*(?:#.*)?\r?$/.exec(line);
    if (!m) continue;
    const start = lineStart + m[1]!.length;
    reviewOrRewrite(c, m[2]!, start, start + m[2]!.length, 'tool-versions');
  }
}

function reviewOrRewrite(c: Ctx, token: string, start: number, end: number, reason: string): void {
  const p = plan(token, c);
  if (p === null) {
    const r = resolveDeclared(token);
    if (r.major !== null && r.major < RUNTIME_TARGET) site(c, start, end, 'REVIEW', 'not-a-plain-literal');
    return;
  }
  if ('review' in p) site(c, start, end, 'REVIEW', p.review);
  else site(c, start, end, 'SAFE', reason, [{ start, end, text: p.replacement }]);
}

function scanMiseToml(c: Ctx): void {
  let offset = 0;
  let inTools = false;
  for (const line of c.text.split('\n')) {
    const lineStart = offset;
    offset += line.length + 1;
    const clean = line.replace(/\r$/, '');
    const sec = /^\s*\[([^\]]+)\]/.exec(clean);
    if (sec) {
      inTools = sec[1]!.trim() === 'tools';
      continue;
    }
    if (!inTools) continue;
    const kv = /^(\s*(?:nodejs|node)\s*=\s*)(["'])([^"']+)\2\s*(?:#.*)?$/.exec(clean);
    if (!kv) continue;
    const start = lineStart + kv[1]!.length + 1;
    const val = kv[3]!;
    reviewOrRewrite(c, val, start, start + val.length, 'mise-toml');
  }
}

function planRangeOrLiteral(raw: string, c: Ctx, start: number, end: number, reason: string): void {
  const v = raw.trim();
  const ge = /^>=\s*v?(\d+)((?:\.\d+){0,2})$/.exec(v);
  const caret = /^\^v?(\d+)((?:\.\d+){0,2})$/.exec(v);
  const bare = /^v?(\d+)((?:\.(?:\d+|x)){0,2})$/.exec(v);
  let replacement: string | null = null;
  if (ge) { if (Number(ge[1]) < RUNTIME_TARGET) replacement = `>=${RUNTIME_TARGET}`; else return; }
  else if (caret) { if (Number(caret[1]) < RUNTIME_TARGET) replacement = caret[2] === '' ? `^${RUNTIME_TARGET}` : `^${RUNTIME_TARGET}.0.0`; else return; }
  else if (bare) {
    if (Number(bare[1]) >= RUNTIME_TARGET) return;
    if (bare[2] === '' || /^(\.x)+$/.test(bare[2]!)) replacement = `${RUNTIME_TARGET}${bare[2]}`;
    else if (c.pin) replacement = c.pin;
    else { c.sawExact = true; site(c, start, end, 'REVIEW', 'exact-version-pin'); return; }
  } else {
    const r = resolveDeclared(raw);
    if (r.major !== null && r.major < RUNTIME_TARGET) site(c, start, end, 'REVIEW', 'complex-range');
    return;
  }
  site(c, start, end, 'SAFE', reason, [{ start, end, text: replacement }]);
}

function scanPackageJson(c: Ctx): void {
  let parsed: unknown;
  try { parsed = JSON.parse(c.text); } catch { return; } // a broken package.json is reported by the other commands
  const pkg = parsed as {
    engines?: { node?: unknown };
    volta?: { node?: unknown };
    devEngines?: { runtime?: unknown };
  } | null;

  const declared = pkg?.engines?.node;
  if (typeof declared === 'string') {
    const re = /("engines"\s*:\s*\{[^{}]*?"node"\s*:\s*)"((?:[^"\\]|\\.)*)"/g;
    const all = [...c.text.matchAll(re)];
    if (all.length !== 1) { const r = resolveDeclared(declared); if (r.major !== null && r.major < RUNTIME_TARGET) site(c, 0, 1, 'REVIEW', 'engines-not-located'); }
    else {
      const hit = all[0]!;
      const raw = hit[2]!;
      if (raw !== declared) { site(c, hit.index!, hit.index! + hit[0].length, 'REVIEW', 'engines-not-located'); }
      else {
        const start = hit.index! + hit[1]!.length + 1;
        planRangeOrLiteral(raw, c, start, start + raw.length, 'engines-node');
      }
    }
  }

  const voltaNode = pkg?.volta?.node;
  if (typeof voltaNode === 'string') {
    const vre = /("volta"\s*:\s*\{[^{}]*?"node"\s*:\s*)"((?:[^"\\]|\\.)*)"/g;
    const all = [...c.text.matchAll(vre)];
    if (all.length === 1 && all[0]![2] === voltaNode) {
      const hit = all[0]!;
      const start = hit.index! + hit[1]!.length + 1;
      planRangeOrLiteral(voltaNode, c, start, start + voltaNode.length, 'volta-node');
    } else {
      const r = resolveDeclared(voltaNode);
      if (r.major !== null && r.major < RUNTIME_TARGET) site(c, 0, 1, 'REVIEW', 'volta-not-located');
    }
  }

  const devRt = pkg?.devEngines?.runtime;
  const devEntries = Array.isArray(devRt) ? devRt : (devRt && typeof devRt === 'object' ? [devRt] : []);
  for (const entry of devEntries) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as { name?: unknown; version?: unknown };
    if (e.name !== 'node' || typeof e.version !== 'string') continue;
    const dre = /("runtime"\s*:\s*(?:\[[\s\S]*?)?\{[^{}]*?"name"\s*:\s*"node"[^{}]*?"version"\s*:\s*)"((?:[^"\\]|\\.)*)"/g;
    const all = [...c.text.matchAll(dre)];
    const hit = all.find((m) => m[2] === e.version);
    if (hit) {
      const start = hit.index! + hit[1]!.length + 1;
      planRangeOrLiteral(e.version, c, start, start + e.version.length, 'devEngines-runtime');
    } else {
      const r = resolveDeclared(e.version);
      if (r.major !== null && r.major < RUNTIME_TARGET) site(c, 0, 1, 'REVIEW', 'devEngines-not-located');
    }
  }
}

function isSetupNode(n: unknown): boolean {
  return isScalar(n) && typeof n.value === 'string' && /^actions\/setup-node@/.test(n.value);
}

function scanWorkflow(c: Ctx): void {
  const doc = parseDocument(c.text);
  if (doc.errors.length > 0) return; // the YAML itself is not ours to judge
  const jobs = doc.get('jobs', true);
  if (!isMap(jobs)) return;
  for (const job of jobs.items) {
    const body = job.value;
    if (!isMap(body)) continue;
    const steps = body.get('steps', true);
    if (isSeq(steps)) {
      for (const step of steps.items) {
        if (!isMap(step) || !isSetupNode(step.get('uses', true))) continue;
        const withMap = step.get('with', true);
        if (!isMap(withMap)) continue;
        const v = withMap.get('node-version', true) as YamlNode | undefined;
        if (!isScalar(v) || !v.range) continue;
        const sc = v as Scalar;
        const [from, to] = sc.range!;
        const raw = c.text.slice(from, to);
        const quote = /^(['"])(.*)\1$/.exec(raw);
        const inner = quote ? quote[2]! : raw;
        if (inner.includes('${{')) { site(c, from, to, 'REVIEW', 'expression'); continue; }
        const p = plan(inner, c);
        if (p === null) {
          const r = resolveDeclared(inner);
          if (r.major !== null && r.major < RUNTIME_TARGET) site(c, from, to, 'REVIEW', 'not-a-plain-literal');
          continue;
        }
        if ('review' in p) { site(c, from, to, 'REVIEW', p.review); continue; }
        const q = quote ? quote[1]! : '';
        site(c, from, to, 'SAFE', 'setup-node', [{ start: from, end: to, text: q + p.replacement + q }]);
      }
    }
    const matrix = body.getIn(['strategy', 'matrix'], true);
    if (isMap(matrix)) {
      for (const key of ['node-version', 'node', 'node_version']) {
        const list = matrix.get(key, true);
        if (!isSeq(list) || !list.range) continue;
        const old = list.items.some((i) => isScalar(i) && resolveDeclared(String(i.value)).major !== null && (resolveDeclared(String(i.value)).major as number) < RUNTIME_TARGET);
        if (old) site(c, list.range[0], list.range[1], 'REVIEW', 'matrix-list');
      }
    }
  }
}

export function analyseRuntimeText(rel: string, text: string, opts: { pin?: string } = {}): RuntimeAnalysis {
  const kind = runtimeFileKind(rel);
  if (!kind) return { sites: [], notes: [] };
  const c: Ctx = { text, starts: lineStarts(text), sites: [], pin: opts.pin, kind, sawExact: false, sawImage: false };
  if (kind === 'dockerfile') scanDockerfile(c);
  else if (kind === 'node-version-file') scanNodeVersionFile(c);
  else if (kind === 'tool-versions') {
    const base = rel.replace(/\\/g, '/').split('/').pop() ?? '';
    if (base === '.mise.toml' || base === 'mise.toml') scanMiseToml(c);
    else scanToolVersions(c);
  }
  else if (kind === 'package-json') scanPackageJson(c);
  else scanWorkflow(c);
  const notes: string[] = [];
  if (c.sawImage) notes.push(NOTE_IMAGE);
  if (c.sawExact) notes.push(NOTE_PIN);
  c.sites.sort((a, b) => a.startLine - b.startLine || a.reason.localeCompare(b.reason));
  return { sites: c.sites, notes };
}
