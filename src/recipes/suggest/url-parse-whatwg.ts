import { Node, SyntaxKind, type SourceFile, type VariableDeclarationList } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { staticString } from '../../core/binding.js';
import { isAssignmentTarget, moduleRefOf, resolveIdentifier } from '../bind.js';
import { review } from './common.js';

/**
 * nexus.suggest.url-parse-whatwg (T37, DEP0169): url.parse('<absolute http(s) literal>') -> new URL('<same literal>'), only when EVERY use of the result is provably identical.
 * Proven identical (executed on Node 16 and 24, see test/t37-url-parse.test.ts): `hostname` and `protocol`, and `pathname` when the literal path is plain (letters, digits, . _ ~ - and /) with no dot segment: url.parse escapes some characters such as ' that URL keeps, found by the differential test.
 * Everything else stays REVIEW without a proposal (REJECTED R06): a variable or relative argument (req.url: new URL throws), a second argument, .search/.hash (null vs ''),
 * .query/.auth/.path (absent on URL), .port ('80' vs ''), IPv6 hosts, dot segments, or the whole result passed on.
 */
const NOTE = 'url.parse is deprecated for application code (DEP0169). For this absolute http(s) literal, every property read here (hostname, protocol, or a pathname without dot segments) is identical on the WHATWG URL object. Review that the result is not used any other way.';

const LITERAL = /^(https?):\/\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)(?::(\d{1,5}))?([/?#][\x21-\x5b\x5d-\x7e]*)?$/i;

interface Provable { props: Set<string> }

/** The set of properties whose value is identical for url.parse and new URL for this literal, or null when the literal is not an absolute http(s) URL this analysis can prove anything about. */
export function provableProperties(literal: string): Provable | null {
  const m = LITERAL.exec(literal);
  if (!m) return null;
  const host = m[2]!;
  const port = m[3];
  const rest = m[4] ?? '';
  if (!/(?:^|\.)[A-Za-z][A-Za-z0-9-]*$/.test(host)) return null; // a numeric last label makes URL treat the host as an IPv4 address
  if (port !== undefined && Number(port) > 65535) return null;
  const props = new Set<string>(['hostname', 'protocol']);
  const q = rest.search(/[?#]/);
  const path = q < 0 ? rest : rest.slice(0, q);
  if (path.startsWith('/') && /^[A-Za-z0-9._~/-]*$/.test(path) && !path.split('/').some((seg) => seg === '.' || seg === '..')) props.add('pathname');
  return { props };
}

function allowedRead(ref: Node, props: Set<string>): boolean {
  const p = ref.getParent();
  if (!Node.isPropertyAccessExpression(p) || p.getExpression() !== ref || p.hasQuestionDotToken()) return false;
  if (!props.has(p.getName()) || isAssignmentTarget(p)) return false;
  const pp = p.getParent();
  if (Node.isDeleteExpression(pp)) return false;
  return true;
}

export function analyseUrlParseWhatwg(sf: SourceFile): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (!text.includes('parse')) return b.sites;
  let urlShadowed: boolean | undefined;
  const shadowed = (): boolean => {
    if (urlShadowed === undefined) {
      urlShadowed = sf.getDescendantsOfKind(SyntaxKind.Identifier).some((id) => {
        if (id.getText() !== 'URL') return false;
        const r = resolveIdentifier(id);
        return r.kind === 'local' || r.kind === 'unproven' || (r.kind === 'module' && !(r.ref.module === 'url' && r.ref.imported === 'URL'));
      });
    }
    return urlShadowed;
  };
  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    let confident = true;
    if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'parse' && !callee.hasQuestionDotToken()) {
      const obj = callee.getExpression();
      const ref = moduleRefOf(obj);
      if (!ref || ref.module !== 'url' || ref.imported !== null) return;
      if (!Node.isIdentifier(obj)) { review(b, 'direct-require-call', n); return; }
      confident = ref.confidence === 'SAFE';
    } else if (Node.isIdentifier(callee)) {
      const r = resolveIdentifier(callee);
      if (r.kind !== 'module' || r.ref.module !== 'url' || r.ref.imported !== 'parse') return;
      confident = r.ref.confidence === 'SAFE';
    } else return;
    if (!confident) { review(b, 'require-not-proven', n); return; }
    const args = n.getArguments();
    if (args.length === 0 || Node.isSpreadElement(args[0]!)) { review(b, 'arguments-not-supported', n); return; }
    const literal = staticString(args[0]);
    const prov = literal === null ? null : provableProperties(literal);
    if (!prov) { review(b, 'argument-not-absolute-literal', n); return; }
    if (args.length > 1) { review(b, 'second-argument-present', n); return; }
    if (shadowed()) { review(b, 'url-shadowed', n); return; }
    const parent = n.getParent();
    let ok = false;
    if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === n) {
      ok = allowedRead(n, prov.props);
    } else if (Node.isVariableDeclaration(parent) && parent.getInitializer() === n && Node.isIdentifier(parent.getNameNode()) && parent.getParent()?.getKind() === SyntaxKind.VariableDeclarationList && (parent.getParent() as VariableDeclarationList).getDeclarationKind() === 'const') {
      const nameNode = parent.getNameNode();
      const sym = nameNode.getSymbol();
      const refs = sym ? sf.getDescendantsOfKind(SyntaxKind.Identifier).filter((i) => i !== nameNode && i.getText() === nameNode.getText() && i.getSymbol() === sym) : null;
      ok = refs !== null && refs.every((r) => allowedRead(r, prov.props));
    }
    if (!ok) { review(b, 'result-use-not-provably-equivalent', n); return; }
    review(b, 'absolute-literal', n, { edits: [{ start: callee.getStart(), end: callee.getEnd(), text: 'new URL' }], note: NOTE });
  });
  return b.sites;
}
