import { Node, SyntaxKind, type NewExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { newAnalysisProject } from '../../core/project.js';
import { resolveExpression, declaresOwnBuffer } from '../bind.js';
import { isTsFile, review } from './common.js';

/**
 * nexus.suggest.buffer-ctor-typed (T37, DEP0005): new Buffer(x) -> Buffer.alloc(x) when the checker proves the argument type is EXACTLY `number`,
 * or Buffer.from(x[, encoding]) when it is EXACTLY `string` (with a string encoding). TypeScript files only; the proof is made with strictNullChecks on,
 * so `number | undefined`, unions, any and unknown prove nothing. Always REVIEW (REJECTED R09): types are unsound at JSON and HTTP boundaries
 * (a field typed number can arrive as a string, and then alloc throws where new Buffer did not). Literal arguments belong to nexus.buffer-ctor-literal (SAFE).
 */
const NOTE_NUMBER = 'new Buffer(number) is deprecated (DEP0005). The TypeScript type of the argument is exactly number, so Buffer.alloc (zero-filled, like new Buffer(number) on Node 8 and later) is the replacement. Types are unsound at JSON and HTTP boundaries: if the value can arrive as a string, Buffer.alloc throws where new Buffer did not.';
const NOTE_STRING = 'new Buffer(string) is deprecated (DEP0005). The TypeScript type of the argument is exactly string, so Buffer.from (same encoding argument) is the replacement. Types are unsound at JSON and HTTP boundaries: if the value can arrive as a number, Buffer.from throws where new Buffer did not.';

const isLiteralArg = (n: Node): boolean => Node.isNumericLiteral(n) || Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n) || Node.isTemplateExpression(n) || Node.isArrayLiteralExpression(n) || Node.isObjectLiteralExpression(n) || (Node.isPrefixUnaryExpression(n) && Node.isNumericLiteral(n.getOperand()));

/** `new Buffer(` nodes of the file that are about the global Buffer. */
function bufferCtorCalls(sf: SourceFile): NewExpression[] {
  const out: NewExpression[] = [];
  sf.forEachDescendant((n) => {
    if (!Node.isNewExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'Buffer') return;
    const r = resolveExpression(callee);
    const isBuffer = r.kind === 'global' || (r.kind === 'module' && r.ref.module === 'buffer' && r.ref.imported === 'Buffer');
    if (isBuffer) out.push(n);
  });
  return out;
}

export function analyseBufferCtorTyped(sf: SourceFile): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (!text.includes('Buffer')) return b.sites;
  const calls = bufferCtorCalls(sf);
  if (calls.length === 0) return b.sites;
  const shadowed = declaresOwnBuffer(sf);
  const file = sf.getFilePath();
  const ts = isTsFile(file);
  // The type proof runs in a private strict in-memory project on the same text, so the shared (non-strict) project is never changed.
  let strict: SourceFile | undefined;
  const strictAt = (start: number): NewExpression | undefined => {
    if (!strict) {
      const p = newAnalysisProject();
      p.compilerOptions.set({ strict: true });
      strict = p.createSourceFile(file, text, { overwrite: true });
    }
    const hit = strict.getDescendantAtPos(start);
    return hit?.getFirstAncestorByKind(SyntaxKind.NewExpression) ?? (Node.isNewExpression(hit) ? hit : undefined);
  };
  for (const n of calls) {
    const args = n.getArguments();
    if (args.length === 0) continue;
    if (args.some((a) => Node.isSpreadElement(a))) { b.left('UNPROVEN', 'type-not-provable', n); continue; }
    if (isLiteralArg(args[0]!)) continue; // a literal argument is nexus.buffer-ctor-literal's
    if (shadowed) { review(b, 'buffer-shadowed', n); continue; }
    if (!ts || n.getTypeArguments().length > 0) { b.left('UNPROVEN', 'type-not-provable', n); continue; }
    const sn = strictAt(n.getStart());
    const first = sn?.getArguments()[0];
    if (!sn || sn.getStart() !== n.getStart() || !first) { b.left('UNPROVEN', 'type-not-provable', n); continue; }
    const t = first.getType();
    const calleeEnd = n.getExpression().getEnd();
    if (t.isNumber() && args.length === 1) {
      review(b, 'type-proven-number', n, { edits: [{ start: n.getStart(), end: calleeEnd, text: 'Buffer.alloc' }], note: NOTE_NUMBER });
    } else if (t.isString() && args.length <= 2) {
      const enc = sn.getArguments()[1];
      if (enc) {
        const et = enc.getType();
        if (!(et.isString() || et.isStringLiteral())) { review(b, 'encoding-not-provable', n); continue; }
      }
      review(b, 'type-proven-string', n, { edits: [{ start: n.getStart(), end: calleeEnd, text: 'Buffer.from' }], note: NOTE_STRING });
    } else {
      b.left('UNPROVEN', 'type-not-provable', n);
    }
  }
  return b.sites;
}
