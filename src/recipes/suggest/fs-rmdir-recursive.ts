import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { meetsFloor } from '../../core/recipe.js';
import { moduleRefOf, resolveIdentifier } from '../bind.js';
import { review } from './common.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.fs-rmdir-recursive (T37, DEP0147): fs.rmdir / fs.rmdirSync / fs.promises.rmdir with the options literal exactly { recursive: true }
 * -> fs.rm / fs.rmSync / fs.promises.rm with the SAME options. Never `force: true` (it would swallow ENOENT, REJECTED R08).
 * Still REVIEW: rmSync deletes a FILE where rmdir threw ENOTDIR, so a human confirms the path is always a directory.
 * Plain rmdir (no recursive) is the correct API and is left alone. A named import (rmdirSync(...)) needs an import edit: REVIEW, no proposal.
 */
const NOTE = 'fs.rmdir with { recursive: true } is deprecated (DEP0147) but still works on Node 24. fs.rm with the same options is the replacement; it does NOT add force. fs.rm also deletes a FILE where fs.rmdir threw ENOTDIR: confirm the path is always a directory.';
const FLOOR = '14.14.0';
const TO_RM: Record<string, string> = { rmdirSync: 'rmSync', rmdir: 'rm' };

type Options = 'exact' | 'other' | 'none';
function optionsKind(arg: Node | undefined): Options {
  if (!arg || !Node.isObjectLiteralExpression(arg)) return 'none';
  const props = arg.getProperties();
  const rec = props.find((p) => Node.isPropertyAssignment(p) && p.getName() === 'recursive');
  if (!rec || !Node.isPropertyAssignment(rec) || rec.getInitializer()?.getText() !== 'true') return 'none';
  return props.length === 1 ? 'exact' : 'other';
}

export function analyseFsRmdirRecursive(sf: SourceFile, ctx?: SuggestContext): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (!text.includes('rmdir')) return b.sites;
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    const opts = optionsKind(n.getArguments()[1]);
    let nameNode: Node;
    if (Node.isPropertyAccessExpression(callee) && TO_RM[callee.getName()] && !callee.hasQuestionDotToken()) {
      const ref = moduleRefOf(callee.getExpression());
      if (!ref || ref.imported !== null) return;
      const isFs = ref.module === 'fs';
      const isFsp = ref.module === 'fs/promises' && callee.getName() === 'rmdir';
      if (!isFs && !isFsp) return;
      if (opts !== 'none' && !Node.isIdentifier(callee.getExpression()) && !Node.isPropertyAccessExpression(callee.getExpression())) { review(b, 'direct-require-call', n); return; }
      nameNode = callee.getNameNode();
    } else if (Node.isIdentifier(callee) && TO_RM[callee.getText()]) {
      const r = resolveIdentifier(callee);
      if (r.kind !== 'module' || (r.ref.module !== 'fs' && r.ref.module !== 'fs/promises') || r.ref.imported !== callee.getText()) return;
      if (opts !== 'none') review(b, 'named-import-needs-import-edit', n);
      return;
    } else return;
    if (opts === 'none') return; // plain rmdir (or options not known): correct API, or nothing provable
    if (opts === 'other') { review(b, 'options-not-exactly-recursive-true', n); return; }
    if (!meetsFloor(ctx?.effectiveNode, FLOOR)) { review(b, 'output-floor-not-met', n); return; }
    review(b, 'recursive-rmdir-to-rm', n, { edits: [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: TO_RM[nameNode.getText()]! }], note: NOTE });
  });
  return b.sites;
}
