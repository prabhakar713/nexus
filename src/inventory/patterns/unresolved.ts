import { Node, SyntaxKind, type CallExpression } from 'ts-morph';
import { resolveIdentifier } from '../../core/p3-compat.js';
import { makeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * Dynamic code loading (T41, SPEC phase 3 section 1.4 `unresolved`): `require(x)` and `import(x)` where x is not a static string, and eval-like calls.
 * Each is UNPROVEN (it can load or create routes, consumers and jobs the map cannot see), so the verdict is never CLEAN while one exists.
 * Unlike `detect`, a relative-looking dynamic require (`require('./routes/' + name)`) is reported: loading plugin files by name is exactly how a service hides routes.
 * `require` must be the CommonJS global or a createRequire result, `eval`/`Function` must be the globals, `vm` calls must be bound to the `vm` module (binding-aware).
 */
const VM_MEMBERS = new Set(['runInThisContext', 'runInNewContext', 'runInContext', 'compileFunction']);

export const unresolved: PatternModule = {
  id: 'unresolved',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: [],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    const add = (node: Node, kind: 'dynamic-require' | 'dynamic-import' | 'eval-like'): void => {
      out.push(makeItem('unresolved', kind, ctx.file, node.getStartLineNumber(), {}, { confidence: 'UNPROVEN', reason: kind }));
    };
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = unwrapExpression(call.getExpression());
      const arg = call.getArguments()[0];
      if (callee.getKind() === SyntaxKind.ImportKeyword) {
        if (arg !== undefined && ctx.strOf(arg) === null) add(call, 'dynamic-import');
        continue;
      }
      if (Node.isIdentifier(callee)) {
        const name = callee.getText();
        if (name === 'require') {
          const r = resolveIdentifier(callee);
          // a `require` that is the global, or the result of createRequire (binding.ts treats both as Node's require)
          const bound = r.kind === 'global' ? null : ctx.symbolOf(callee);
          const isNodeRequire = r.kind === 'global' || (bound !== null && bound.module === 'module' && shapeOf(bound) === '.createRequire()');
          if (isNodeRequire && arg !== undefined && ctx.strOf(arg) === null) add(call, 'dynamic-require');
        } else if ((name === 'eval' || name === 'Function') && resolveIdentifier(callee).kind === 'global') add(call, 'eval-like');
        else {
          // const req = createRequire(import.meta.url); req(name)
          const bound = ctx.symbolOf(callee);
          if (bound !== null && bound.module === 'module' && shapeOf(bound) === '.createRequire()' && arg !== undefined && ctx.strOf(arg) === null) add(call, 'dynamic-require');
        }
        continue;
      }
      if (Node.isPropertyAccessExpression(callee) && VM_MEMBERS.has(callee.getName())) {
        const sym = ctx.symbolOf(callee.getExpression());
        if (sym !== null && sym.module === 'vm' && sym.steps.length === 0) add(call, 'eval-like');
      }
    }
    for (const n of ctx.all(SyntaxKind.NewExpression)) {
      if (!Node.isNewExpression(n)) continue;
      const callee = unwrapExpression(n.getExpression());
      if (Node.isIdentifier(callee) && callee.getText() === 'Function' && resolveIdentifier(callee).kind === 'global') add(n, 'eval-like');
      else if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'Script') {
        const sym = ctx.symbolOf(callee.getExpression());
        if (sym !== null && sym.module === 'vm' && sym.steps.length === 0) add(n, 'eval-like');
      }
    }
    return out;
  },
};
