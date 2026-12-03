import { Node, SyntaxKind, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

export function analyseUseObjectPropertyShorthand(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
    const nameNode = prop.getNameNode();
    const init = prop.getInitializer();
    if (!init || !Node.isIdentifier(nameNode) || !Node.isIdentifier(init)) continue;
    if (nameNode.getText() !== init.getText()) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'object-property-shorthand',
      startLine: sf.getLineAndColumnAtPos(prop.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(prop.getEnd()).line,
      edits: [{ start: prop.getStart(), end: prop.getEnd(), text: nameNode.getText() }],
    });
  }

  for (const binding of sf.getDescendantsOfKind(SyntaxKind.BindingElement)) {
    const propName = binding.getPropertyNameNode();
    const nameNode = binding.getNameNode();
    if (!propName || !Node.isIdentifier(propName) || !Node.isIdentifier(nameNode)) continue;
    if (propName.getText() !== nameNode.getText()) continue;
    if (binding.getInitializer() || binding.getDotDotDotToken()) continue;

    sites.push({
      confidence: 'SAFE',
      reason: 'destructuring-property-shorthand',
      startLine: sf.getLineAndColumnAtPos(binding.getStart()).line,
      endLine: sf.getLineAndColumnAtPos(binding.getEnd()).line,
      edits: [{ start: binding.getStart(), end: binding.getEnd(), text: nameNode.getText() }],
    });
  }

  return sites.sort((a, b) => a.startLine - b.startLine);
}

export const useObjectPropertyShorthandRecipe = defineRecipe(
  {
    id: 'nexus.use-object-property-shorthand',
    description:
      'Simplify `{ x: x }` and `const { x: x } = obj` to shorthand `{ x }` (adapted from OpenRewrite UseObjectPropertyShorthand).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseUseObjectPropertyShorthand,
);
