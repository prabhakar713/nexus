import { Node, SyntaxKind, type BinaryExpression } from 'ts-morph';
import { makeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { DestinationKind, PatternModule, RawItem } from '../types.js';

/**
 * IBM MQ through the `ibmmq` package (T41, SPEC phase 3 section 1.6). BEST EFFORT and second-hand (SPEC 0.8): nothing here was confirmed against the package.
 * Shape used: an object descriptor `const od = new mq.MQOD(); od.ObjectName = 'QUEUE.NAME'` (or `ObjectString` for a topic) bound to `ibmmq`, and the role read from the open options
 * of `mq.Open|OpenSync|OpenPromise(hConn, od, openOptions)` in the same file (`MQOO_INPUT*` or `MQOO_BROWSE` = consumer, `MQOO_OUTPUT` = producer). A subscription descriptor
 * `new mq.MQSD()` is a consumer. When the role cannot be read, BOTH a consumer and a producer item are reported as UNPROVEN `unproven-receiver` (the map says "something
 * uses this queue" rather than guessing). The SPEC table makes `unproven-receiver` UNPROVEN, so these items keep the verdict from ever being CLEAN. Queue manager names, channels and credentials are never read.
 */
const OPEN_MEMBERS = new Set(['Open', 'OpenSync', 'OpenPromise']);

function rolesFromOpenOptions(ctx: FileCtx, od: Node): { consumer: boolean; producer: boolean } | null {
  const odDecl = Node.isIdentifier(od) ? od.getSymbol()?.getDeclarations()[0] : undefined;
  if (odDecl === undefined) return null;
  for (const call of ctx.calls()) {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee) || !OPEN_MEMBERS.has(callee.getName())) continue;
    const sym = ctx.symbolOf(callee);
    if (sym === null || sym.module !== 'ibmmq') continue;
    const args = call.getArguments();
    const a1 = args[1] === undefined ? undefined : unwrapExpression(args[1]);
    if (a1 === undefined || !Node.isIdentifier(a1) || a1.getSymbol()?.getDeclarations()[0] !== odDecl) continue;
    const optArg = args[2];
    if (optArg === undefined) return null;
    const init = Node.isIdentifier(unwrapExpression(optArg)) ? ctx.constInitOf(unwrapExpression(optArg)) : undefined;
    const text = optArg.getText() + ' ' + (init === undefined ? '' : init.getText());
    const consumer = /MQOO_(INPUT|BROWSE)/.test(text);
    const producer = /MQOO_OUTPUT/.test(text);
    return consumer || producer ? { consumer, producer } : null;
  }
  return null;
}

export const messagingIbmmq: PatternModule = {
  id: 'messaging-ibmmq',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['ibmmq'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    if (!ctx.importsPackage('ibmmq')) return out;
    for (const b of ctx.all<BinaryExpression>(SyntaxKind.BinaryExpression)) {
      if (b.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
      const left = unwrapExpression(b.getLeft());
      if (!Node.isPropertyAccessExpression(left)) continue;
      const member = left.getName();
      if (member !== 'ObjectName' && member !== 'ObjectString') continue;
      const holder = unwrapExpression(left.getExpression());
      const sym = ctx.symbolOf(holder);
      if (sym === null || sym.module !== 'ibmmq') continue;
      const shape = shapeOf(sym);
      if (shape !== '.MQOD!' && shape !== '.MQSD!') continue;
      const kind: DestinationKind = member === 'ObjectString' ? 'topic' : 'queue';
      const destination = ctx.strOf(b.getRight());
      const line = left.getNameNode().getStartLineNumber();
      const dyn = destination === null ? ({ confidence: 'UNPROVEN', reason: 'dynamic-path' } as const) : undefined;
      const roles = shape === '.MQSD!' ? { consumer: true, producer: false } : rolesFromOpenOptions(ctx, holder);
      const push = (cat: 'message-consumer' | 'message-producer', unproven: boolean): void => {
        const opts = dyn ?? (unproven ? ({ confidence: 'UNPROVEN', reason: 'unproven-receiver' } as const) : {});
        if (cat === 'message-consumer') out.push(makeItem(cat, 'ibmmq', ctx.file, line, { destinationKind: kind, destination }, opts));
        else out.push(makeItem(cat, 'ibmmq', ctx.file, line, { destinationKind: kind, destination }, opts));
      };
      if (roles === null) { push('message-consumer', true); push('message-producer', true); continue; }
      if (roles.consumer) push('message-consumer', false);
      if (roles.producer) push('message-producer', false);
    }
    return out;
  },
};
