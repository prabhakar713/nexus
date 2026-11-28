import { Node, SyntaxKind, type ClassDeclaration, type Decorator } from 'ts-morph';
import { resolveIdentifier } from '../../core/p3-compat.js';
import { makeItem, routeItem, type PathRes } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import { joinPath } from '../literals.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * NestJS controllers (T41, SPEC phase 3 section 1.4).
 * Second-hand call shapes (SPEC 0.8): class decorator `@Controller(prefix?)` and method decorators `@Get|Post|Put|Delete|Patch|Options|Head|All(path?)` imported from
 * `@nestjs/common` (an aliased import is followed by binding.ts); `NestFactory.create(...)` imported from `@nestjs/core` gives the `nest-bootstrap` entry point.
 * Not modelled: `setGlobalPrefix`, URI versioning, `@MessagePattern` microservice handlers, controllers registered through dynamic modules. Confirmed against nothing (offline).
 */
const NEST_VERBS = new Map<string, string>([
  ['Get', 'GET'], ['Post', 'POST'], ['Put', 'PUT'], ['Delete', 'DELETE'], ['Patch', 'PATCH'], ['Options', 'OPTIONS'], ['Head', 'HEAD'], ['All', 'ALL'],
]);

/** The member of `@nestjs/common` a decorator refers to, or null. */
function nestMember(decorator: Decorator): string | null {
  const callee = unwrapExpression(decorator.getExpression());
  const target = Node.isCallExpression(callee) ? unwrapExpression(callee.getExpression()) : callee;
  if (!Node.isIdentifier(target)) return null;
  const r = resolveIdentifier(target);
  return r.kind === 'module' && r.ref.module === '@nestjs/common' ? r.ref.imported : null;
}

function decoratorArgs(decorator: Decorator): Node[] {
  const e = unwrapExpression(decorator.getExpression());
  return Node.isCallExpression(e) ? e.getArguments() : [];
}

/** The path list of a Nest decorator argument: nothing -> root, string or array of strings, `{ path }` option object (controller). */
function nestPaths(ctx: FileCtx, arg: Node | undefined, allowObject: boolean): PathRes[] {
  if (arg === undefined) return [{ kind: 'static', value: '' }];
  const e = unwrapExpression(arg);
  if (allowObject && Node.isObjectLiteralExpression(e)) {
    const p = ctx.prop(e, 'path');
    return p === undefined ? [{ kind: 'static', value: '' }] : ctx.pathsOf(p.value);
  }
  return ctx.pathsOf(e);
}

export const httpNest: PatternModule = {
  id: 'http-nest',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['@nestjs/common', '@nestjs/core'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    for (const cls of ctx.all<ClassDeclaration>(SyntaxKind.ClassDeclaration)) {
      const controller = cls.getDecorators().find((d) => nestMember(d) === 'Controller');
      if (controller === undefined) continue;
      const prefixes = nestPaths(ctx, decoratorArgs(controller)[0], true);
      for (const method of cls.getMethods()) {
        for (const dec of method.getDecorators()) {
          const member = nestMember(dec);
          const verb = member === null ? undefined : NEST_VERBS.get(member);
          if (verb === undefined) continue;
          const line = dec.getStartLineNumber();
          for (const pre of prefixes) {
            for (const own of nestPaths(ctx, decoratorArgs(dec)[0], false)) {
              const dynamicPrefix = pre.kind === 'dynamic';
              const partial = pre.kind === 'partial' || own.kind === 'partial';
              const prefixText = pre.kind === 'dynamic' ? null : joinPath(pre.value) === '/' ? null : joinPath(pre.value);
              const ownText = own.kind === 'dynamic' ? '' : own.value;
              const res: PathRes = own.kind === 'dynamic' ? { kind: 'dynamic' } : { kind: partial ? 'partial' : 'static', value: ownText === '' ? '/' : joinPath(ownText) };
              out.push(routeItem(ctx.file, { kind: 'nestjs', line, method: verb, path: res, prefix: prefixText, prefixDynamic: dynamicPrefix, scope: 'controller' }));
            }
          }
        }
      }
    }
    // NestFactory.create(...) from @nestjs/core: the bootstrap entry point.
    for (const call of ctx.calls()) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'create') continue;
      const sym = ctx.symbolOf(call);
      if (sym === null || sym.module !== '@nestjs/core' || shapeOf(sym) !== '.NestFactory.create()') continue;
      out.push(makeItem('entry-point', 'nest-bootstrap', ctx.file, ctx.nameLine(callee), { entryKind: 'nest-bootstrap' }));
    }
    return out;
  },
};
