import { Node, type CallExpression, type Identifier, type ObjectLiteralExpression, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site, type TextEdit } from '../core/edit.js';
import { addUnproven, moduleRefOf, resolveIdentifier } from './bind.js';
import { staticString } from '../core/binding.js';

/**
 * T35 nexus.rsa-pss-options: crypto.generateKeyPair('rsa-pss', { hash, mgf1Hash }, cb) and generateKeyPairSync -> { hashAlgorithm, mgf1HashAlgorithm }
 * (DEP0154: documentation-only deprecation since 16.10, runtime deprecation in 20, End-of-Life in Node 25, so the old names are still accepted on 24).
 * The new names are accepted from Node 16.10 (EXECUTED in the catalogue on 16.20.2 to 24.22.3; re-executed here on 24.22.3: both spellings give the same key details),
 * so the recipe's outputFloor is 16.10.0.
 *
 * SAFE: `<ns>.generateKeyPair(Sync)(` with the FIRST argument the string literal 'rsa-pss' and the SECOND an object literal whose members are plain properties
 * (no spread, computed key, accessor or method), `<ns>` a plain identifier bound to node:crypto, and for each renamed key the new name absent.
 * A shorthand `{ hash }` becomes `{ hashAlgorithm: hash }` so the value is kept.
 * REVIEW (reported, not rewritten): options that is not an object literal, a spread or computed key, old and new name both present, a duplicated old name,
 * a named import / destructured require / direct require, a key type that is not a literal while the options object names `hash` or `mgf1Hash`.
 */
const RENAME: Record<string, string> = { hash: 'hashAlgorithm', mgf1Hash: 'mgf1HashAlgorithm' };
const MEMBERS = ['generateKeyPair', 'generateKeyPairSync'];

function keyName(p: Node): string | null {
  if (Node.isShorthandPropertyAssignment(p)) return p.getName();
  if (Node.isPropertyAssignment(p)) {
    const nn = p.getNameNode();
    if (Node.isIdentifier(nn)) return nn.getText();
    if (Node.isStringLiteral(nn) || Node.isNoSubstitutionTemplateLiteral(nn)) return nn.getLiteralValue();
  }
  return null; // spread, method, accessor, computed key, numeric key
}

/** Edits for one options literal, or a REVIEW reason. */
function renameEdits(opts: ObjectLiteralExpression): { review: string } | { edits: TextEdit[] } {
  const props = opts.getProperties();
  const names = props.map(keyName);
  if (names.some((nm) => nm === null)) return { review: props.some((p) => Node.isSpreadAssignment(p)) ? 'spread-options' : 'option-member-not-plain' };
  const edits: TextEdit[] = [];
  for (const [i, p] of props.entries()) {
    const old = names[i]!;
    const neu = RENAME[old];
    if (!neu) continue;
    if (names.includes(neu)) return { review: 'old-and-new-name-both-present' };
    if (names.filter((x) => x === old).length > 1) return { review: 'duplicated-option' };
    if (Node.isShorthandPropertyAssignment(p)) edits.push({ start: p.getStart(), end: p.getEnd(), text: `${neu}: ${old}` });
    else if (Node.isPropertyAssignment(p)) {
      const nn = p.getNameNode();
      const q = Node.isIdentifier(nn) ? '' : nn.getText()[0]!; // keep the quote character of a quoted key
      edits.push({ start: nn.getStart(), end: nn.getEnd(), text: `${q}${neu}${q}` });
    }
  }
  return { edits };
}

export function analyseRsaPssOptions(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  const judge = (call: CallExpression, form: 'namespace' | 'named' | 'destructured' | 'indirect' | 'direct', confidence: string): void => {
    const [kind, opts] = call.getArguments();
    if (!kind || Node.isSpreadElement(kind)) return;
    const k = staticString(kind);
    if (k === null) {
      // a key type held in a variable: only worth a report when the options object names the legacy keys
      if (opts && Node.isObjectLiteralExpression(opts) && opts.getProperties().some((p) => keyName(p) !== null && RENAME[keyName(p)!])) b.left('REVIEW', 'key-type-not-literal', call);
      return;
    }
    if (k !== 'rsa-pss') return;
    if (form === 'named') { b.left('REVIEW', 'named-import', call); return; }
    if (form === 'destructured') { b.left('REVIEW', 'destructured-require', call); return; }
    if (form === 'indirect') { b.left('REVIEW', 'indirect-binding', call); return; }
    if (form === 'direct') { b.left('REVIEW', 'direct-require-call', call); return; }
    if (confidence !== 'SAFE') { b.left('REVIEW', 'require-not-proven', call); return; }
    if (!opts || !Node.isObjectLiteralExpression(opts)) { b.left('REVIEW', 'options-not-object-literal', call); return; }
    const r = renameEdits(opts);
    if ('review' in r) { b.left('REVIEW', r.review, call); return; }
    if (r.edits.length > 0) b.safe('rename-options', r.edits);
  };

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (Node.isPropertyAccessExpression(callee) && MEMBERS.includes(callee.getName())) {
      const obj = callee.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'crypto' || ref.imported !== null) return;
      judge(n, Node.isIdentifier(obj) ? 'namespace' : 'direct', ref.confidence);
      return;
    }
    if (Node.isIdentifier(callee)) {
      const r = resolveIdentifier(callee as Identifier);
      if (r.kind !== 'module' || r.ref.module !== 'crypto' || r.ref.imported === null || !MEMBERS.includes(r.ref.imported)) return;
      judge(n, r.ref.how === 'import-specifier' ? 'named' : r.ref.how === 'destructured' ? 'destructured' : 'indirect', r.ref.confidence);
    }
  });

  addUnproven(sf, b, 'crypto', MEMBERS);
  return b.sites;
}
