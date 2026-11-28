import { isMap, isScalar, parseAllDocuments, visit, type Scalar } from 'yaml';
import type { RecipeContext } from '../../core/recipe.js';
import type { Site } from '../../core/edit.js';
import { planVersionLiteral } from '../../core/runtime-bump.js';
import { baseName, codenameMajor, ConfigSites, physicalLines, pinOf, targetOf } from './shared.js';
import { defineConfigRecipe, type ConfigFile } from './types.js';

/**
 * nexus.cfg.container-node-tag (T36): the official Docker image `node` moves to the target major.
 *  - Dockerfile: FROM node:<tag> and COPY --from=node:<tag> (--platform and AS are kept; continuation lines and comments are not instructions);
 *    an ARG default behind FROM node:${ARG}[-suffix] is moved when the ARG is declared once before the first FROM and used nowhere else.
 *  - docker-compose, .gitlab-ci.yml and bitbucket-pipelines.yml: every `image:` value (and `image: { name: }` in GitLab CI) read with the yaml library.
 * SAFE only for the official image with a plain numeric tag and one of the suffixes '', slim, alpine, bookworm, bookworm-slim.
 * An exact tag (18.19.1) moves to ctx.pin or is REVIEW. A digest, a variable, a distro or Alpine-version suffix, a codename tag and
 * another registry or organisation are REVIEW or ignored and are never edited. Docker tags were NOT checked against a registry (offline).
 */

const SAFE_SUFFIX = new Set(['', '-slim', '-alpine', '-bookworm', '-bookworm-slim']);
type Verdict = { edit: { from: number; to: number; text: string; reason: string } } | { review: string } | null;

/** The version part of a numeric tag is [vStart, vEnd) inside the tag; the suffix after it is kept. */
function judgeTag(tag: string, ctx: RecipeContext | undefined): { vEnd: number; verdict: Verdict } | null {
  const t = /^(\d+)((?:\.\d+){0,2})(-[A-Za-z0-9._-]+)?$/.exec(tag);
  if (!t) return null;
  const target = targetOf(ctx);
  if (Number(t[1]) >= target) return null;
  const vEnd = t[1]!.length + t[2]!.length;
  const suffix = t[3] ?? '';
  if (!SAFE_SUFFIX.has(suffix)) return { vEnd, verdict: { review: 'distro-or-alpine-version-suffix' } };
  const p = planVersionLiteral(t[1]! + t[2]!, pinOf(ctx), target);
  if (p === null) return null;
  if ('review' in p) return { vEnd, verdict: { review: 'exact-pin-needs-approved-version' } };
  return { vEnd, verdict: { edit: { from: 0, to: vEnd, text: p.replacement, reason: suffix.includes('alpine') ? 'image-tag-alpine' : 'image-tag' } } };
}

interface RefParts { name: string; tag: string; digest: boolean; tagStart: number }

/** Split `name[:tag][@digest]`. */
function splitRef(ref: string): RefParts {
  const at = ref.indexOf('@');
  const nameAndTag = at >= 0 ? ref.slice(0, at) : ref;
  // the tag colon is the first one after the last slash that comes before any variable (a registry port has its colon before a slash; ${V:-18} has a colon inside)
  const dollar = nameAndTag.indexOf('$');
  const head = dollar >= 0 ? nameAndTag.slice(0, dollar) : nameAndTag;
  const colon = nameAndTag.indexOf(':', head.lastIndexOf('/') + 1);
  return { name: colon >= 0 ? nameAndTag.slice(0, colon) : nameAndTag, tag: colon >= 0 ? nameAndTag.slice(colon + 1) : '', digest: at >= 0, tagStart: colon >= 0 ? colon + 1 : -1 };
}

const OFFICIAL_NAME = /^(docker\.io\/)?(library\/)?node$/;
const PRIVATE_NODE_NAME = /\/node$/; // registry.example/base/node, myorg/node

/**
 * Analyse one image reference that starts at `refStart` in the text. `variable` is called for a tag that is a variable.
 * Returns true when the reference is an official or private `node` image.
 */
function judgeRef(b: ConfigSites, ref: string, refStart: number, ctx: RecipeContext | undefined, onVariable: (tag: string, tagStart: number, hasDigest: boolean, official: boolean) => void): void {
  const parts = splitRef(ref);
  const official = OFFICIAL_NAME.test(parts.name);
  const priv = !official && PRIVATE_NODE_NAME.test(parts.name);
  if (!official && !priv) return; // another image, or a lookalike such as nodejs, mynode or nginx
  if (parts.tag === '') return; // untagged or digest-only: there is no version literal to judge
  const tagAbs = refStart + parts.tagStart;
  if (/[$]/.test(parts.tag)) { onVariable(parts.tag, tagAbs, parts.digest, official); return; }
  const j = judgeTag(parts.tag, ctx);
  if (j === null) {
    // not a numeric tag: an old LTS codename tag (hydrogen, iron, ...) names an older line and is a decision
    const cn = /^([a-z]+)(-[A-Za-z0-9._-]+)?$/.exec(parts.tag);
    if (cn && !/^(lts|latest|current|alpine|slim|bookworm|bullseye|buster|stretch|jessie)$/.test(cn[1]!)) {
      const major = codenameMajor(cn[1]!);
      if (major !== null && major < targetOf(ctx)) b.review('codename-tag', refStart, refStart + ref.length);
    }
    return;
  }
  if (priv) { b.review('private-registry-or-digest-image', refStart, refStart + ref.length); return; }
  if (parts.digest) { b.review('digest-pinned', refStart, refStart + ref.length); return; }
  const v = j.verdict;
  if (v === null) return;
  if ('review' in v) { b.review(v.review, refStart, refStart + ref.length); return; }
  b.safe(v.edit.reason, [{ start: tagAbs + v.edit.from, end: tagAbs + v.edit.to, text: v.edit.text }]);
}

// ---------------------------------------------------------------- Dockerfile

interface ArgDefault { value: string; valueStart: number; line: number; count: number; global: boolean }
interface ArgUse { name: string; suffix: string; line: number; refStart: number; refEnd: number }

/** The escape character of the file: a backslash, or the backtick of a `# escape=` parser directive. */
function escapeChar(text: string): string {
  for (const l of physicalLines(text)) {
    const m = /^\s*#\s*([A-Za-z]+)\s*=\s*(\S+)\s*$/.exec(l.raw);
    if (!m) break; // parser directives are only valid at the very top
    if (m[1]!.toLowerCase() === 'escape' && (m[2] === '`' || m[2] === '\\')) return m[2];
  }
  return '\\';
}

function analyseDockerfile(text: string, ctx: RecipeContext | undefined): Site[] {
  const b = new ConfigSites(text);
  const esc = escapeChar(text);
  const lines = physicalLines(text);
  const defaults = new Map<string, ArgDefault>();
  const uses: ArgUse[] = [];
  const knownUseRanges: Array<[number, number]> = [];
  const argLine = new Map<string, number>(); // ARG name -> number of `ARG name=...` lines
  let seenFrom = false;
  let continued = false;
  lines.forEach((l, idx) => {
    const wasContinued = continued;
    const trimmed = l.raw.trimEnd();
    if (/^\s*#/.test(l.raw)) return; // comment (also inside a continued instruction); does not change the continuation state
    continued = trimmed.endsWith(esc);
    if (wasContinued) return; // a continuation line is part of the instruction above, never an instruction start
    const a = /^(\s*ARG\s+([A-Za-z_][A-Za-z0-9_]*)=)(?:"([^"\s$]*)"|'([^'\s$]*)'|([^\s"'$]+))\s*$/i.exec(l.raw);
    if (a) {
      const name = a[2]!;
      const value = a[3] ?? a[4] ?? a[5]!;
      const quoted = a[3] !== undefined || a[4] !== undefined;
      argLine.set(name, (argLine.get(name) ?? 0) + 1);
      defaults.set(name, { value, valueStart: l.start + a[1]!.length + (quoted ? 1 : 0), line: idx + 1, count: argLine.get(name)!, global: !seenFrom });
      return;
    }
    const f = /^(\s*FROM\s+(?:--\S+\s+)*)(\S+)/i.exec(l.raw);
    if (f) {
      const ref = f[2]!;
      const refStart = l.start + f[1]!.length;
      judgeRef(b, ref, refStart, ctx, (tag, tagStart, hasDigest, official) => {
        if (!official) { b.review('private-registry-or-digest-image', refStart, refStart + ref.length); return; }
        const v = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?(?:-(.+))?$/.exec(tag.replace(/@.*$/, ''));
        if (!v || hasDigest) { b.review(hasDigest ? 'digest-pinned' : 'variable-tag', refStart, refStart + ref.length); return; }
        uses.push({ name: v[1]!, suffix: v[2] ?? '', line: idx + 1, refStart, refEnd: refStart + ref.length });
        knownUseRanges.push([tagStart, tagStart + tag.length]);
      });
      seenFrom = true;
      return;
    }
    const c = /^(\s*COPY\s+(?:--\S+\s+)*?--from=)(\S+)/i.exec(l.raw);
    if (c) judgeRef(b, c[2]!, l.start + c[1]!.length, ctx, (_tag, _at, hasDigest, official) => b.review(!official ? 'private-registry-or-digest-image' : hasDigest ? 'digest-pinned' : 'variable-tag', l.start + c[1]!.length, l.start + c[1]!.length + c[2]!.length));
  });

  // ARG defaults behind FROM node:${ARG}[-suffix]
  const byName = new Map<string, ArgUse[]>();
  for (const u of uses) byName.set(u.name, [...(byName.get(u.name) ?? []), u]);
  for (const [name, list] of byName) {
    const d = defaults.get(name);
    const reviewAll = (reason: string) => { for (const u of list) b.review(reason, u.refStart, u.refEnd); };
    if (!d) { reviewAll('arg-without-default-in-file'); continue; }
    if (!d.global) { reviewAll('arg-not-declared-before-first-from'); continue; }
    if (d.count > 1) { reviewAll('arg-declared-more-than-once'); continue; }
    if (usedElsewhere(lines, name, knownUseRanges)) { reviewAll('arg-used-elsewhere'); continue; }
    let verdictReview: string | null = null;
    let edit: { from: number; to: number; text: string; reason: string } | null = null;
    for (const u of list) {
      if (/[$]/.test(u.suffix)) { verdictReview = 'variable-tag'; break; }
      const full = d.value + (u.suffix ? '-' + u.suffix : '');
      const j = judgeTag(full, ctx);
      if (j === null) continue; // already at or above the target, or not a version
      if (j.verdict === null) continue;
      if ('review' in j.verdict) { verdictReview = j.verdict.review; break; }
      // the suffix the FROM adds must also be a safe one; the version literal lives in the default
      if (j.vEnd > d.value.length) { verdictReview = 'variable-tag'; break; }
      edit = j.verdict.edit;
    }
    if (verdictReview) { for (const u of list) b.review(verdictReview, u.refStart, u.refEnd); continue; }
    if (edit) b.safe('arg-default', [{ start: d.valueStart + edit.from, end: d.valueStart + edit.to, text: edit.text }]);
  }
  return b.result();
}

/** True when the ARG is read anywhere other than as the tag of a node image: ${NAME}, $NAME, in a non-comment line. */
function usedElsewhere(lines: Array<{ raw: string; start: number }>, name: string, known: Array<[number, number]>): boolean {
  const re = new RegExp('\\$\\{?' + name + '(?![A-Za-z0-9_])', 'g');
  for (const l of lines) {
    if (/^\s*#/.test(l.raw)) continue;
    for (const m of l.raw.matchAll(re)) {
      const at = l.start + m.index!;
      if (!known.some(([s, e]) => at >= s && at < e)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- YAML pipelines (docker-compose, .gitlab-ci.yml, bitbucket-pipelines.yml)

function analyseYamlImages(text: string, ctx: RecipeContext | undefined): Site[] {
  const b = new ConfigSites(text);
  const docs = parseAllDocuments(text);
  const list = Array.isArray(docs) ? docs : [docs];
  if (list.some((d) => d.errors.length > 0)) return []; // the YAML itself is not ours to judge
  const seen = new Set<number>();
  const handle = (n: unknown): void => {
    if (!isScalar(n) || typeof n.value !== 'string' || !n.range) return;
    const sc = n as Scalar;
    const [from, to] = sc.range!;
    if (seen.has(from)) return;
    seen.add(from);
    const raw = text.slice(from, to);
    const q = raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0] ? 1 : 0;
    const innerText = raw.slice(q, raw.length - q);
    if (innerText !== sc.value) return; // an escape or a folded scalar: no range-bounded edit can be proven
    judgeRef(b, innerText, from + q, ctx, (_tag, _at, hasDigest, official) => b.review(!official ? 'private-registry-or-digest-image' : hasDigest ? 'digest-pinned' : 'variable-tag', from + q, from + q + innerText.length));
  };
  for (const doc of list) {
    visit(doc, {
      Pair(_key, pair) {
        const k = pair.key;
        if (!isScalar(k) || k.value !== 'image') return;
        const v = pair.value;
        if (isScalar(v)) handle(v);
        else if (isMap(v)) handle(v.get('name', true)); // GitLab CI: image: { name: node:18, entrypoint: [''] }
      },
    });
  }
  return b.result();
}

export function analyseContainerNodeTag(file: ConfigFile, ctx?: RecipeContext): Site[] {
  const base = baseName(file.path);
  const lower = base.toLowerCase();
  if (base === 'Dockerfile' || base.startsWith('Dockerfile.') || lower.endsWith('.dockerfile')) return analyseDockerfile(file.text, ctx);
  if (/\.ya?ml$/i.test(base)) return analyseYamlImages(file.text, ctx);
  return [];
}

export const containerNodeTagRecipe = defineConfigRecipe({
  id: 'nexus.cfg.container-node-tag',
  description: 'The official node image moves to Node 24: Dockerfile FROM node:<tag> and COPY --from=node:<tag> (--platform and AS are kept), an ARG default behind FROM node:${ARG}, and the image: value in docker-compose, .gitlab-ci.yml and bitbucket-pipelines.yml. SAFE only for a plain numeric tag with no suffix or one of slim, alpine, bookworm, bookworm-slim. An exact tag moves to the bank-approved pin only when one is given, else REVIEW. A digest, a variable, a distro or Alpine-version suffix (bullseye, alpine3.19), a codename tag and a private registry image are REVIEW and never edited. Tags are not checked against a registry (offline): run docker pull for each changed tag; alpine images use musl libc.',
  appliesTo: 24,
  risk: 'medium',
  bankingSensitive: false,
  affects: [14, 16, 18, 20, 22],
  files: [
    '**/Dockerfile', '**/Dockerfile.*', '**/*.Dockerfile', '**/*.dockerfile',
    '**/docker-compose*.yml', '**/docker-compose*.yaml', '**/compose.yml', '**/compose.yaml', '**/.gitlab-ci.yml', '**/bitbucket-pipelines.yml',
  ],
}, analyseContainerNodeTag);
