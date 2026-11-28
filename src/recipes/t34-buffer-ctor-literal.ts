import { Node, type Identifier, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText, type RecipeContext } from '../core/recipe.js';
import { declaresOwnBuffer, resolveIdentifier } from './bind.js';
import { unwrapExpr } from './t34-common.js';

/** Largest integer literal sent to Buffer.alloc. Anything bigger is more likely a mistake than a size, so a human looks at it. */
const MAX_ALLOC_LITERAL = 2 ** 30;

/**
 * T34. new Buffer('lit'[, 'enc']) and Buffer([..]) become Buffer.from(...); new Buffer(16) becomes Buffer.alloc(16). DEP0005
 * (https://nodejs.org/api/deprecations.html#DEP0005): runtime warning for application code, still works on Node 24, so this is risk reduction.
 * Source read for the equivalence (Node v14.21.3 lib/buffer.js, recorded in the catalogue): Buffer(arg) with a number is Buffer.alloc(arg) (zero-filled since Node 8),
 * with anything else it is Buffer.from(arg, encodingOrOffset, length).
 * SAFE (Buffer must be the global or a named import / destructure from node:buffer, and the file must not declare its own Buffer):
 *   one string literal, no-substitution or substituted template literal argument, optionally followed by a string literal encoding -> Buffer.from;
 *   one array literal -> Buffer.from; one non-negative decimal integer literal up to 2^30 -> Buffer.alloc.
 * REVIEW (reported, not rewritten): every other argument (a number cannot be told from a string: see the typed suggestion), a fractional, negative, hex or huge number,
 * a non-literal encoding, a spread, no argument, and every call in a file that declares its own Buffer (function, class, parameter, variable, import from
 * another module such as safe-buffer) or whose Buffer comes from another module.
 * Buffer.from, Buffer.alloc, Buffer.allocUnsafe and globalThis.Buffer(...) are not touched.
 */
export function analyseBufferCtorLiteral(sf: SourceFile, ctx?: RecipeContext): Site[] {
  const b = new SiteBuilder(sf.getFullText());
  const own = declaresOwnBuffer(sf);
  const filePath = sf.getFilePath();
  sf.forEachDescendant((n) => {
    if (!(Node.isCallExpression(n) || Node.isNewExpression(n))) return;
    const callee = n.getExpression();
    if (!Node.isIdentifier(callee) || callee.getText() !== 'Buffer') return;
    if (own) { b.left('REVIEW', 'file-declares-own-buffer', n); return; }
    const r = resolveIdentifier(callee as Identifier);
    const node = r.kind === 'global' || (r.kind === 'module' && r.ref.module === 'buffer' && r.ref.imported === 'Buffer' && r.ref.confidence === 'SAFE');
    if (!node) { b.left('REVIEW', r.kind === 'unproven' ? 'unproven-binding' : 'buffer-not-node-global', n); return; }
    const args = n.getArguments();
    const method = chooseMethod(args);
    if (method.review === 'argument-type-unknown' && ctx?.typeOfExpr && args.length >= 1 && args.length <= 2) {
      const first = unwrapExpr(args[0]!);
      if (ctx.typeOfExpr(filePath, first.getStart(), first.getEnd()) === 'string') {
        if (args.length === 1 || Node.isStringLiteral(args[1]!) || ctx.typeOfExpr(filePath, args[1]!.getStart(), args[1]!.getEnd()) === 'string') {
          b.safe('typed-string-to-from', [{ start: n.getStart(), end: callee.getEnd(), text: 'Buffer.from' }]);
          return;
        }
      }
    }
    if (method.review) { b.left('REVIEW', method.review, n); return; }
    // `new Buffer(` -> `Buffer.from(`: the edit covers `new Buffer` (or just `Buffer`); the argument list is untouched.
    b.safe(method.method === 'from' ? 'literal-to-from' : 'integer-literal-to-alloc', [{ start: n.getStart(), end: callee.getEnd(), text: `Buffer.${method.method}` }]);
  });
  return b.sites;
}

function chooseMethod(args: Node[]): { method: 'from' | 'alloc'; review?: undefined } | { review: string; method?: undefined } {
  if (args.length === 0) return { review: 'no-arguments' };
  if (args.length > 2 || args.some((a) => Node.isSpreadElement(a))) return { review: 'unexpected-arguments' };
  const first = unwrapExpr(args[0]!);
  const stringLike = Node.isStringLiteral(first) || Node.isNoSubstitutionTemplateLiteral(first) || Node.isTemplateExpression(first);
  if (args.length === 2) {
    if (!stringLike) return { review: 'argument-type-unknown' };
    return Node.isStringLiteral(args[1]!) ? { method: 'from' } : { review: 'encoding-not-literal' };
  }
  if (stringLike || Node.isArrayLiteralExpression(first)) return { method: 'from' };
  if (Node.isNumericLiteral(first)) {
    const text = first.getText();
    if (!/^(0|[1-9]\d*)$/.test(text)) return { review: 'number-not-plain-integer' };
    return Number(text) <= MAX_ALLOC_LITERAL ? { method: 'alloc' } : { review: 'number-too-large' };
  }
  return { review: 'argument-type-unknown' };
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseBufferCtorLiteral, file, text);
  return { text: r.text, edits: r.edits };
}
