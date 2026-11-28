import { Node, type CallExpression } from 'ts-morph';
import { makeItem } from '../build.js';
import { shapeOf, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * amqplib consumers and producers (T41, SPEC phase 3 section 1.4 and 1.6).
 * Second-hand call shapes (SPEC 0.8): `amqp.connect(url)` -> `.createChannel()` / `.createConfirmChannel()`; on a channel `consume(queue, fn)` (consumer),
 * `sendToQueue(queue, content)` and `publish(exchange, routingKey, content)` (producers). The default exchange `''` is reported as a queue named by the routing key.
 * The callback API (`amqplib/callback_api`) passes the connection and channel as callback parameters, which cannot be proven: those calls are UNPROVEN
 * `unproven-receiver` when the file imports amqplib and the call has a literal destination. Connection URLs are never read into the output. Confirmed against nothing (offline).
 */
function isChannel(ctx: FileCtx, recv: Node): boolean {
  const sym = ctx.symbolOf(recv);
  if (sym === null || !(sym.module === 'amqplib' || sym.module.startsWith('amqplib/'))) return false;
  const shape = shapeOf(sym);
  return /^(\.default)?\.connect\(\)\.(createChannel|createConfirmChannel)\(\)$/.test(shape);
}

export const messagingAmqplib: PatternModule = {
  id: 'messaging-amqplib',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['amqplib'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    if (!ctx.importsPackage('amqplib')) return out;
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      if (name !== 'consume' && name !== 'sendToQueue' && name !== 'publish') continue;
      const args = call.getArguments();
      const line = ctx.nameLine(callee);
      const proven = isChannel(ctx, callee.getExpression());
      const symRecv = ctx.symbolOf(callee.getExpression());
      if (!proven && symRecv !== null) continue; // a value of some other package
      if (proven) ctx.claimed.add(call);
      const opts = proven ? {} : ({ confidence: 'UNPROVEN', reason: 'unproven-receiver' } as const);
      const first = args[0];
      if (first === undefined) continue;
      const firstStr = ctx.strOf(first);
      if (!proven && firstStr === null) continue; // unproven shapes are only reported with a literal destination
      const dynamicFirst = { confidence: 'UNPROVEN', reason: 'dynamic-path' } as const;
      if (name === 'consume' || name === 'sendToQueue') {
        if (name === 'consume' && args.length < 2) continue;
        if (name === 'sendToQueue' && args.length < 2) continue;
        const extra = firstStr === null ? dynamicFirst : opts;
        if (name === 'consume') out.push(makeItem('message-consumer', 'amqplib', ctx.file, line, { destinationKind: 'queue', destination: firstStr }, extra));
        else out.push(makeItem('message-producer', 'amqplib', ctx.file, line, { destinationKind: 'queue', destination: firstStr }, extra));
        continue;
      }
      // publish(exchange, routingKey, content)
      if (args.length < 3) continue;
      const routing = ctx.strOf(args[1]);
      if (firstStr === '') {
        out.push(makeItem('message-producer', 'amqplib', ctx.file, line, { destinationKind: 'queue', destination: routing }, routing === null ? dynamicFirst : opts));
        continue;
      }
      if (firstStr === null) { out.push(makeItem('message-producer', 'amqplib', ctx.file, line, { destinationKind: 'exchange', destination: null, routingKey: routing }, dynamicFirst)); continue; }
      out.push(makeItem('message-producer', 'amqplib', ctx.file, line, { destinationKind: 'exchange', destination: firstStr, routingKey: routing }, routing === null ? { confidence: 'UNPROVEN', reason: 'dynamic-path' } : opts));
    }
    return out;
  },
};
