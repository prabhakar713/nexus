import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { parseVersion } from './t35-common.js';

/**
 * import ... assert { ... } -> with { ... }. Leaves the word assert in strings and comments alone.
 * The rewrite is purely syntactic, so it is SAFE wherever the keyword is the real syntax. A shorthand `{ assert }` option
 * would become the invalid `{ with }`, so it is REVIEW and left unchanged.
 *
 * T35 AMEND (catalogue entry 24): the `with` keyword must also be PARSED by the tools that read the file and RUN by the runtime, so every site is REVIEW
 * (reported with a reason, never rewritten) when the project context says so:
 *   - ctx.typescript is a version below 5.3 (TypeScript parses `with` only from 5.3; an unreadable version string fails closed). A null/absent value means the
 *     project declares no TypeScript, which is the "no TS" case of the catalogue and does not block.
 *   - ctx.effectiveNode is an exact version below the floor of its release line: `with` runs from Node 18.20.0, 20.10.0 and 21.0.0 (outputFloor 18.20.0 on the
 *     recipe covers the major-only and older case with the reason output-floor-not-met; this file adds the 20.x and 19.x gaps with the same reason).
 */
export function analyseImportAssertions(sf: SourceFile, ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const blocked = blockReason(ctx);
  sf.forEachDescendant((n) => {
    if (Node.isImportDeclaration(n) || Node.isExportDeclaration(n)) {
      const attrs = n.getAttributes();
      if (attrs && /^\s*assert\b/.test(attrs.getText())) {
        if (blocked) { b.left('REVIEW', blocked, attrs); return; }
        const start = attrs.getStart();
        b.safe('static-import-assert', [{ start, end: start + 'assert'.length, text: 'with' }]);
      }
    }
    if (Node.isCallExpression(n) && n.getExpression().getKind() === SyntaxKind.ImportKeyword) {
      const opts = n.getArguments()[1];
      if (opts && Node.isObjectLiteralExpression(opts)) {
        const prop = opts.getProperty('assert');
        if (prop && Node.isPropertyAssignment(prop)) {
          if (blocked) { b.left('REVIEW', blocked, prop); return; }
          const name = prop.getNameNode();
          b.safe('dynamic-import-assert', [{ start: name.getStart(), end: name.getEnd(), text: 'with' }]);
        } else if (prop && Node.isShorthandPropertyAssignment(prop)) {
          b.left('REVIEW', 'shorthand-assert-option', prop);
        }
      }
    }
  });
  return b.sites;
}

/** Why a rewrite to `with` is not provably usable on this project, or null. */
function blockReason(ctx: RecipeContext | undefined): string | null {
  const ts = ctx?.typescript ?? null;
  if (ts !== null) {
    const v = parseVersion(ts);
    if (!v || v[0] < 5 || (v[0] === 5 && v[1] < 3)) return 'typescript-below-5.3';
  }
  const eff = ctx?.effectiveNode ?? null;
  if (eff !== null) {
    const v = parseVersion(eff);
    if (!v) return 'output-floor-not-met';
    const exact = eff.split('.').length >= 3 && !eff.endsWith('.0.0');
    if (exact) {
      const [maj, min] = v;
      const ok = maj >= 21 || (maj === 20 && min >= 10) || (maj === 18 && min >= 20);
      if (!ok) return 'output-floor-not-met';
    }
  }
  return null;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseImportAssertions, file, text);
  return { text: r.text, edits: r.edits };
}
