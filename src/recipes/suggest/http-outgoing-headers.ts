import { Node, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { declarationsOf } from '../../core/binding.js';
import { isAssignmentTarget, moduleRefOf, resolveIdentifier } from '../bind.js';
import { isGlobalIdentifier, review } from './common.js';

/**
 * nexus.suggest.http-outgoing-headers (T37, DEP0066, removed in Node 24: res._headers is undefined there): res._headers -> res.getHeaders(), READ sites only,
 * and only when the receiver is PROVEN an http.ServerResponse / OutgoingMessage / ClientRequest: the second parameter of an inline callback given to
 * http.createServer or https.createServer, or a parameter or variable annotated with one of those types imported from node:http or node:https.
 * res._headerNames was an object keyed by lower-case name with the original-case name as value, getHeaderNames() is an array of lower-case names (executed on Node 16, see HANDOFF):
 * only the shape Object.keys(res._headerNames) is proposed (-> res.getHeaderNames()); any other use of _headerNames is REVIEW without a proposal.
 * Write sites (res._headers = ..., res._headers.x = ..., delete res._headers.x) stay REVIEW without a proposal (REJECTED R22).
 */
const NOTE_HEADERS = 'res._headers was removed in Node 24 (undefined there). res.getHeaders() returns the same header values, keyed by lower-case name, as a copy. Read sites only; the receiver is proven an http response here.';
const NOTE_NAMES = 'res._headerNames was removed in Node 24. As an object it mapped lower-case names to original-case names; Object.keys of it equals res.getHeaderNames() (lower-case names, same order). The original-case spelling is not available from getHeaderNames().';
const HTTP_TYPES = new Set(['ServerResponse', 'OutgoingMessage', 'ClientRequest']);
const HTTP_MODULES = new Set(['http', 'https']);

function isHttpTypeNode(t: Node | undefined): boolean {
  if (!t || !Node.isTypeReference(t)) return false;
  const name = t.getTypeName();
  if (Node.isIdentifier(name)) {
    const r = resolveIdentifier(name);
    return r.kind === 'module' && HTTP_MODULES.has(r.ref.module) && r.ref.imported !== null && HTTP_TYPES.has(r.ref.imported) && r.ref.how === 'import-specifier';
  }
  if (Node.isQualifiedName(name)) {
    const left = name.getLeft();
    if (!HTTP_TYPES.has(name.getRight().getText()) || !Node.isIdentifier(left)) return false;
    const r = resolveIdentifier(left);
    return r.kind === 'module' && HTTP_MODULES.has(r.ref.module) && r.ref.imported === null;
  }
  return false;
}

function isCreateServerCallee(callee: Node): boolean {
  if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'createServer') {
    const ref = moduleRefOf(callee.getExpression());
    return !!ref && HTTP_MODULES.has(ref.module) && ref.imported === null;
  }
  if (Node.isIdentifier(callee) && callee.getText() === 'createServer') {
    const r = resolveIdentifier(callee);
    return r.kind === 'module' && HTTP_MODULES.has(r.ref.module) && r.ref.imported === 'createServer';
  }
  return false;
}

type Receiver = 'proven' | 'unproven' | 'other';
function receiverOf(id: Identifier): Receiver {
  const decl = declarationsOf(id)[0];
  if (!decl) return 'unproven'; // an undeclared name: nothing is known
  if (Node.isParameterDeclaration(decl)) {
    if (isHttpTypeNode(decl.getTypeNode())) return 'proven';
    const fn = decl.getParent();
    if ((Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) && fn.getParameters()[1] === decl && Node.isIdentifier(decl.getNameNode())) {
      const call = fn.getParent();
      if (Node.isCallExpression(call) && call.getArguments().includes(fn) && isCreateServerCallee(call.getExpression())) return 'proven';
    }
    return 'unproven';
  }
  if (Node.isVariableDeclaration(decl) && isHttpTypeNode(decl.getTypeNode())) return 'proven';
  return 'other'; // a local object, class, import: not a http response this analysis can name
}

export function analyseHttpOutgoingHeaders(sf: SourceFile): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (!text.includes('_header')) return b.sites;
  sf.forEachDescendant((n) => {
    if (!Node.isPropertyAccessExpression(n) || n.hasQuestionDotToken()) return;
    const name = n.getName();
    if (name !== '_headers' && name !== '_headerNames') return;
    const obj = n.getExpression();
    if (!Node.isIdentifier(obj)) return;
    const recv = receiverOf(obj);
    if (recv === 'other') return;
    if (recv === 'unproven') { b.left('UNPROVEN', 'receiver-not-proven', n); return; }
    const parent = n.getParent();
    const written = isAssignmentTarget(n)
      || ((Node.isPropertyAccessExpression(parent) || Node.isElementAccessExpression(parent)) && parent.getExpression() === n && (isAssignmentTarget(parent) || Node.isDeleteExpression(parent.getParent())))
      || Node.isDeleteExpression(parent);
    if (written) { review(b, 'write-site', n); return; }
    if (name === '_headers') {
      review(b, 'receiver-proven-read', n, { edits: [{ start: n.getNameNode().getStart(), end: n.getNameNode().getEnd(), text: 'getHeaders()' }], note: NOTE_HEADERS });
      return;
    }
    if (Node.isCallExpression(parent) && parent.getArguments().length === 1 && parent.getArguments()[0] === n) {
      const keys = parent.getExpression();
      if (Node.isPropertyAccessExpression(keys) && keys.getName() === 'keys' && isGlobalIdentifier(keys.getExpression(), 'Object')) {
        review(b, 'receiver-proven-keys-read', parent, { edits: [{ start: parent.getStart(), end: parent.getEnd(), text: `${obj.getText()}.getHeaderNames()` }], note: NOTE_NAMES });
        return;
      }
    }
    review(b, 'headerNames-shape-differs', n);
  });
  return b.sites;
}


