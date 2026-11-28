import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import { z } from 'zod';
import { findUnproven, resolveExpression } from '../core/binding.js';
import { lineOfOffset, lineStarts, type Site } from '../core/edit.js';
import { defineRecipe, type Recipe } from '../core/recipe.js';

export const DeclarativeRecipeSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,80}$/),
  title: z.string().min(1),
  module: z.string().min(1),
  members: z.array(z.string().min(1)).min(1),
  mode: z.enum(['call-template', 'member-rename']),
  replacementTemplate: z.string().min(1).optional(),
  targetMember: z.string().min(1).optional(),
  sinceMajor: z.number().int().min(14).max(30).default(24),
  risk: z.enum(['low', 'medium', 'high']).default('low'),
  bankingSensitive: z.boolean().default(false),
  fixtures: z.array(z.object({
    name: z.string().min(1),
    code: z.string().min(1),
    expected: z.string().optional(),
    shouldChange: z.boolean().default(true),
  })).optional(),
}).superRefine((v, ctx) => {
  if (v.mode === 'call-template' && !v.replacementTemplate) {
    ctx.addIssue({ code: 'custom', message: 'call-template mode requires replacementTemplate' });
  }
  if (v.mode === 'member-rename' && !v.targetMember) {
    ctx.addIssue({ code: 'custom', message: 'member-rename mode requires targetMember' });
  }
});

export type DeclarativeRecipeSpec = z.infer<typeof DeclarativeRecipeSchema>;

function calleeModuleMember(expr: Node): { module: string; member: string } | null {
  const res = resolveExpression(expr);
  if (res.kind === 'module') {
    return { module: res.ref.module, member: res.ref.imported ?? '*' };
  }
  if (Node.isPropertyAccessExpression(expr)) {
    const base = resolveExpression(expr.getExpression());
    if (base.kind === 'module') return { module: base.ref.module, member: expr.getName() };
  }
  return null;
}

/** Compile a declarative recipe spec into a binding-aware, sandbox-pure NEXUS Recipe. */
export function compileDeclarativeRecipe(rawSpec: unknown): Recipe {
  const spec = DeclarativeRecipeSchema.parse(rawSpec);
  const memberSet = new Set(spec.members);

  return defineRecipe(
    {
      id: spec.id,
      description: spec.title,
      appliesTo: spec.sinceMajor,
      risk: spec.risk,
      bankingSensitive: spec.bankingSensitive,
    },
    (sf: SourceFile): Site[] => {
      const sites: Site[] = [];
      const starts = lineStarts(sf.getFullText());
      const seenLines = new Set<number>();

      if (spec.mode === 'call-template') {
        const tmpl = spec.replacementTemplate!;
        const maxArgIndex = [...tmpl.matchAll(/\$arg(\d+)/g)].reduce((m, x) => Math.max(m, Number(x[1])), -1);

        for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
          const target = calleeModuleMember(call.getExpression());
          if (!target || target.module !== spec.module || !memberSet.has(target.member)) continue;

          const args = call.getArguments();
          const startLine = lineOfOffset(starts, call.getStart());
          const endLine = lineOfOffset(starts, Math.max(call.getStart(), call.getEnd() - 1));
          if (args.some((a) => Node.isSpreadElement(a)) || args.length <= maxArgIndex) {
            sites.push({ confidence: 'UNPROVEN', reason: 'unknown-arguments', startLine, endLine, edits: [] });
            seenLines.add(startLine);
            continue;
          }

          let text = tmpl;
          for (let i = 0; i <= maxArgIndex; i++) {
            text = text.split(`$arg${i}`).join(args[i]!.getText());
          }
          if (text !== call.getText()) {
            sites.push({
              confidence: 'SAFE',
              reason: 'declarative-call-template',
              startLine,
              endLine,
              edits: [{ start: call.getStart(), end: call.getEnd(), text }],
            });
            seenLines.add(startLine);
          }
        }
      } else {
        const targetMember = spec.targetMember!;
        for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
          if (!memberSet.has(pa.getName()) || pa.getName() === targetMember) continue;
          const base = resolveExpression(pa.getExpression());
          if (base.kind !== 'module' || base.ref.module !== spec.module) continue;
          const nameNode = pa.getNameNode();
          const startLine = lineOfOffset(starts, pa.getStart());
          const endLine = lineOfOffset(starts, Math.max(pa.getStart(), pa.getEnd() - 1));
          sites.push({
            confidence: 'SAFE',
            reason: 'declarative-member-rename',
            startLine,
            endLine,
            edits: [{ start: nameNode.getStart(), end: nameNode.getEnd(), text: targetMember }],
          });
          seenLines.add(startLine);
        }
      }

      for (const u of findUnproven(sf, {
        candidate: (mod, mem) => mod === spec.module && (mem === '*' || memberSet.has(mem)),
        dynamicLoads: true,
      })) {
        const line = u.node.getStartLineNumber();
        if (!seenLines.has(line)) {
          sites.push({ confidence: 'UNPROVEN', reason: u.reason, startLine: line, endLine: line, edits: [] });
        }
      }

      return sites;
    },
  );
}
