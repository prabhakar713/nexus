import { Node, type SourceFile } from 'ts-morph';
import { SiteBuilder, type Site } from '../core/edit.js';
import { rewriteText } from '../core/recipe.js';
import { moduleRefOf } from './bind.js';

/**
 * NestJS 10 -> 11 migration checks (binding-aware for `@nestjs/common` and `@nestjs/core`):
 *   - Flags `CacheModule.register(...)` / `CacheModule.registerAsync(...)` from `@nestjs/common`
 *     as REVIEW (moved to `@nestjs/cache-manager`).
 *   - Flags `app.listen(...)` / `NestFactory.create(...)` from `@nestjs/core` for Express v5 / Fastify v5
 *     path-to-regexp route wildcard compatibility check.
 */
export function analyseNestJsUpgrade(sf: SourceFile): Site[] {
  const b = new SiteBuilder(sf.getFullText());

  // 1. Rewrite standalone `import { CacheModule } from '@nestjs/common'` -> `'@nestjs/cache-manager'`
  //    and standalone `import { HttpModule } from '@nestjs/common'` -> `'@nestjs/axios'`
  for (const imp of sf.getImportDeclarations()) {
    if (imp.getModuleSpecifierValue() !== '@nestjs/common') continue;
    const named = imp.getNamedImports();
    if (named.length === 1 && !imp.getDefaultImport() && !imp.getNamespaceImport()) {
      const importedName = named[0]!.getName();
      const spec = imp.getModuleSpecifier();
      const quote = spec.getText()[0] === '"' ? '"' : "'";
      if (importedName === 'CacheModule') {
        b.safe('nestjs-cache-module-import', [
          { start: spec.getStart(), end: spec.getEnd(), text: `${quote}@nestjs/cache-manager${quote}` },
        ]);
      } else if (importedName === 'HttpModule') {
        b.safe('nestjs-http-module-import', [
          { start: spec.getStart(), end: spec.getEnd(), text: `${quote}@nestjs/axios${quote}` },
        ]);
      }
    }
  }

  sf.forEachDescendant((n) => {
    if (!Node.isCallExpression(n)) return;
    const callee = n.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return;

    const method = callee.getName();
    const obj = callee.getExpression();
    const ref = moduleRefOf(obj);
    if (!ref) return;

    if (ref.module === '@nestjs/common' && ref.imported === 'CacheModule' && (method === 'register' || method === 'registerAsync')) {
      b.left('REVIEW', 'nestjs-cache-module-moved: CacheModule was removed from @nestjs/common; migrate to @nestjs/cache-manager.', n);
      return;
    }

    if (ref.module === '@nestjs/core' && ref.imported === 'NestFactory' && method === 'create') {
      b.left('REVIEW', 'nestjs-v11-bootstrap-check: Verify Express 5 / Fastify 5 route wildcard compatibility for NestFactory.create() on NestJS 11.', n);
    }
  });

  return b.sites;
}

export function runOnText(file: string, text: string): { text: string; edits: number } {
  const r = rewriteText(analyseNestJsUpgrade, file, text);
  return { text: r.text, edits: r.edits };
}
