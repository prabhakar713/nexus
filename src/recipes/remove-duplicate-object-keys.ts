import { Node, SyntaxKind, type ObjectLiteralElementLike, type SourceFile } from 'ts-morph';
import type { Site } from '../core/edit.js';
import { defineRecipe } from '../core/recipe.js';

function staticPropertyKey(prop: ObjectLiteralElementLike): string | null {
  if (!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop)) {
    return null;
  }
  const nameNode = prop.getNameNode();
  if (Node.isIdentifier(nameNode)) return nameNode.getText();
  if (Node.isStringLiteral(nameNode) || Node.isNumericLiteral(nameNode)) {
    return String(nameNode.getLiteralValue());
  }
  return null;
}

export function analyseRemoveDuplicateObjectKeys(sf: SourceFile): Site[] {
  const sites: Site[] = [];

  for (const obj of sf.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)) {
    const props = obj.getProperties();
    if (props.length < 2) continue;

    const lastIndexByKey = new Map<string, number>();
    const keys: Array<string | null> = props.map((p) => staticPropertyKey(p));
    keys.forEach((k, idx) => {
      if (k !== null) lastIndexByKey.set(k, idx);
    });

    for (let i = 0; i < props.length; i++) {
      const k = keys[i];
      if (k === null) continue;
      const lastIdx = lastIndexByKey.get(k)!;
      if (i < lastIdx) {
        const cur = props[i]!;
        const next = props[i + 1]!;
        sites.push({
          confidence: 'SAFE',
          reason: 'duplicate-object-key',
          startLine: sf.getLineAndColumnAtPos(cur.getStart()).line,
          endLine: sf.getLineAndColumnAtPos(cur.getEnd()).line,
          edits: [{ start: cur.getStart(), end: next.getStart(), text: '' }],
        });
      }
    }
  }

  return sites;
}

export const removeDuplicateObjectKeysRecipe = defineRecipe(
  {
    id: 'nexus.remove-duplicate-object-keys',
    description:
      'Remove shadowed earlier duplicate keys in object literals, keeping the last occurrence (adapted from OpenRewrite RemoveDuplicateObjectKeys).',
    appliesTo: 14,
    risk: 'low',
    bankingSensitive: false,
  },
  analyseRemoveDuplicateObjectKeys,
);
