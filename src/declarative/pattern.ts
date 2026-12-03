import { Node, SyntaxKind } from 'ts-morph';
import { newAnalysisProject } from '../core/project.js';

export type ConstraintFn<T extends Node = Node> = (node: T) => boolean;

export interface CapturePlaceholder<T extends Node = Node> {
  readonly kind: 'nexus-capture';
  readonly name: string;
  readonly constraint?: ConstraintFn<T>;
}

export function capture<T extends Node = Node>(name: string, constraint?: ConstraintFn<T>): CapturePlaceholder<T> {
  return { kind: 'nexus-capture', name, ...(constraint ? { constraint } : {}) };
}

export function and<T extends Node = Node>(...constraints: ConstraintFn<T>[]): ConstraintFn<T> {
  return (node: T) => constraints.every((c) => c(node));
}

export function or<T extends Node = Node>(...constraints: ConstraintFn<T>[]): ConstraintFn<T> {
  return (node: T) => constraints.some((c) => c(node));
}

export function not<T extends Node = Node>(constraint: ConstraintFn<T>): ConstraintFn<T> {
  return (node: T) => !constraint(node);
}

export interface CompiledPattern {
  match(target: Node): Record<string, Node> | null;
  render(captures: Record<string, Node>, template: string): string;
}

const sharedProject = newAnalysisProject();

function parsePatternExpr(source: string): Node | null {
  const sf = sharedProject.createSourceFile('/__nexus_pat.ts', source + ';', { overwrite: true });
  const stmt = sf.getStatements()[0];
  if (!stmt || !Node.isExpressionStatement(stmt)) return null;
  return stmt.getExpression();
}

function matchNodes(
  pat: Node,
  target: Node,
  placeholders: Map<string, CapturePlaceholder<any>>,
  bound: Record<string, Node>,
): boolean {
  if (Node.isIdentifier(pat)) {
    const cap = placeholders.get(pat.getText());
    if (cap) {
      if (cap.constraint && !cap.constraint(target)) return false;
      const existing = bound[cap.name];
      if (existing) return existing.getText() === target.getText();
      bound[cap.name] = target;
      return true;
    }
  }

  if (pat.getKind() !== target.getKind()) return false;

  if (Node.isCallExpression(pat) && Node.isCallExpression(target)) {
    if (!matchNodes(pat.getExpression(), target.getExpression(), placeholders, bound)) return false;
    const pArgs = pat.getArguments();
    const tArgs = target.getArguments();
    if (pArgs.length !== tArgs.length) return false;
    return pArgs.every((pa, i) => matchNodes(pa, tArgs[i]!, placeholders, bound));
  }

  if (Node.isPropertyAccessExpression(pat) && Node.isPropertyAccessExpression(target)) {
    return (
      pat.getName() === target.getName() &&
      matchNodes(pat.getExpression(), target.getExpression(), placeholders, bound)
    );
  }

  if (Node.isBinaryExpression(pat) && Node.isBinaryExpression(target)) {
    return (
      pat.getOperatorToken().getKind() === target.getOperatorToken().getKind() &&
      matchNodes(pat.getLeft(), target.getLeft(), placeholders, bound) &&
      matchNodes(pat.getRight(), target.getRight(), placeholders, bound)
    );
  }

  if (
    Node.isIdentifier(pat) ||
    Node.isStringLiteral(pat) ||
    Node.isNumericLiteral(pat) ||
    pat.getKind() === SyntaxKind.TrueKeyword ||
    pat.getKind() === SyntaxKind.FalseKeyword
  ) {
    return pat.getText() === target.getText();
  }

  return pat.getText() === target.getText();
}

export function pattern(strings: TemplateStringsArray, ...caps: CapturePlaceholder<any>[]): CompiledPattern {
  const placeholders = new Map<string, CapturePlaceholder<any>>();
  let exprText = '';
  for (let i = 0; i < strings.length; i++) {
    exprText += strings[i];
    if (i < caps.length) {
      const marker = `__nx_cap_${i}__`;
      placeholders.set(marker, caps[i]!);
      exprText += marker;
    }
  }

  const patAst = parsePatternExpr(exprText);

  return {
    match(target: Node): Record<string, Node> | null {
      if (!patAst) return null;
      const bound: Record<string, Node> = {};
      return matchNodes(patAst, target, placeholders, bound) ? bound : null;
    },
    render(captures: Record<string, Node>, template: string): string {
      return template.replace(/\$\{([A-Za-z0-9_]+)\}/g, (full, name: string) => {
        const node = captures[name];
        return node ? node.getText() : full;
      });
    },
  };
}
