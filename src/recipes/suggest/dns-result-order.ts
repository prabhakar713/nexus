import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../../core/edit.js';
import { declarationsOf } from '../../core/binding.js';
import { review } from './common.js';
import type { SuggestContext } from './types.js';

/**
 * nexus.suggest.dns-result-order (T37): code that connects to a `localhost` literal and sets no address-family or result-order option.
 * Advice only, never an edit (REJECTED R17: replacing localhost with 127.0.0.1 breaks TLS names, Host headers and allow-lists; a process-wide order change is a decision).
 * The proposal is the process-level setting, printed as text: NODE_OPTIONS=--dns-result-order=ipv4first, or dns.setDefaultResultOrder('ipv4first') at start-up.
 * One site per file (the first literal). Nothing is reported when the project already sets the order (ctx.dnsOrderConfigured), when the file sets a `family` option,
 * calls setDefaultResultOrder or names dns-result-order, or when the effective Node is 18 or later (the default is already `verbatim` there and stays so on 24).
 */
const NOTE = "Set NODE_OPTIONS=--dns-result-order=ipv4first in the service's start command, or call dns.setDefaultResultOrder('ipv4first') at start-up (Node 16.4 or later). It changes the address order for every connection of the process. Better fixes: make the dependency listen on both address families, or name 127.0.0.1 explicitly for a target that listens on IPv4 only. NEXUS does not change this for you.";
const URL_LOCALHOST = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?localhost(?::\d+)?(?:[/?#]|$)/i;
const HOST_PORT = /^localhost:\d+$/i;

function isLocalhostLiteral(s: string): boolean {
  return /^localhost$/i.test(s) || URL_LOCALHOST.test(s) || HOST_PORT.test(s);
}

export function analyseDnsResultOrder(sf: SourceFile, ctx?: SuggestContext): Site[] {
  const text = sf.getFullText();
  const b = new SiteBuilder(text);
  if (ctx?.dnsOrderConfigured === true) return b.sites;
  if (!/localhost/i.test(text)) return b.sites;
  const eff = ctx?.effectiveNode;
  if (eff) {
    const major = Number(eff.split('.')[0]);
    if (Number.isFinite(major) && major >= 18) return b.sites;
  }
  if (/dns-result-order|setDefaultResultOrder/.test(text)) return b.sites;
  const hasFamily = sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment).some((p) => p.getName().replace(/['"]/g, '') === 'family')
    || sf.getDescendantsOfKind(SyntaxKind.ShorthandPropertyAssignment).some((p) => p.getName() === 'family');
  if (hasFamily) return b.sites;
  const hit: { node?: Node } = {};
  sf.forEachDescendant((n, traversal) => {
    if (hit.node) { traversal.stop(); return; }
    if (!Node.isStringLiteral(n) && !Node.isNoSubstitutionTemplateLiteral(n)) return;
    const value = n.getLiteralValue();
    if (!isLocalhostLiteral(value)) return;
    const p = n.getParent();
    if (!p) return;
    if (Node.isImportDeclaration(p) || Node.isExportDeclaration(p) || Node.isExternalModuleReference(p) || Node.isCaseClause(p) || Node.isLiteralTypeNode(p)) return;
    if (Node.isBinaryExpression(p)) {
      const k = p.getOperatorToken().getKind();
      if (k === SyntaxKind.EqualsEqualsToken || k === SyntaxKind.EqualsEqualsEqualsToken || k === SyntaxKind.ExclamationEqualsToken || k === SyntaxKind.ExclamationEqualsEqualsToken) return;
    }
    if (Node.isCallExpression(p) && p.getExpression().getText() === 'require' && declarationsOf(p.getExpression()).length === 0) return;
    hit.node = n;
  });
  if (hit.node) review(b, 'localhost-without-order', hit.node, { edits: [], note: NOTE });
  return b.sites;
}
