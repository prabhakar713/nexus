import { Node, type CallExpression, type ObjectLiteralExpression } from 'ts-morph';
import { makeItem } from '../build.js';
import { shapeOf, unwrapExpression, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * kafkajs consumers and producers (T41, SPEC phase 3 section 1.4 and 1.6).
 * Second-hand call shapes (SPEC 0.8): `new Kafka(config)` -> `.consumer({ groupId })` / `.producer()`; `consumer.subscribe({ topic | topics })`;
 * `producer.send({ topic, messages })`; `producer.sendBatch({ topicMessages: [{ topic }] })`. The consumer item sits at the `subscribe` call and takes its
 * `group` from the `consumer({ groupId })` creation reached through the symbol table. When the instance cannot be proven but the file imports kafkajs and the call
 * has the shape with a literal topic, the item is UNPROVEN `unproven-receiver`. Broker lists, client ids and message contents are never read into the output. Confirmed against nothing (offline).
 */
type Role = 'consumer' | 'producer';

function roleOf(ctx: FileCtx, recv: Node): { role: Role; creation: Node | undefined } | null {
  const sym = ctx.symbolOf(recv);
  if (sym === null || sym.module !== 'kafkajs') return null;
  const shape = shapeOf(sym);
  const creation = sym.nodes[sym.nodes.length - 1];
  if (shape === '.Kafka!.consumer()' || shape === '.default.Kafka!.consumer()') return { role: 'consumer', creation };
  if (shape === '.Kafka!.producer()' || shape === '.default.Kafka!.producer()') return { role: 'producer', creation };
  return null;
}

interface Topic { name: string | null }

function topicsOf(ctx: FileCtx, obj: ObjectLiteralExpression, keys: readonly string[]): Topic[] | null {
  for (const key of keys) {
    const p = ctx.prop(obj, key);
    if (p === undefined) continue;
    const arr = p.value === undefined ? undefined : ctx.arrayOf(p.value);
    const nodes = arr !== undefined ? arr.getElements() : p.value === undefined ? [] : [p.value];
    return nodes.map((n) => ({ name: Node.isSpreadElement(n) ? null : ctx.strOf(n) }));
  }
  return null;
}

function groupOf(ctx: FileCtx, creation: Node | undefined): { group: string | null; dynamic: boolean } {
  if (creation === undefined || !Node.isCallExpression(creation)) return { group: null, dynamic: false };
  const arg = creation.getArguments()[0];
  const obj = ctx.objectOf(arg);
  if (obj === undefined) return { group: null, dynamic: arg !== undefined };
  const p = ctx.prop(obj, 'groupId');
  if (p === undefined) return { group: null, dynamic: ctx.hasSpread(obj) };
  const g = ctx.strOf(p.value);
  return { group: g, dynamic: g === null };
}

export const messagingKafkajs: PatternModule = {
  id: 'messaging-kafkajs',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['kafkajs'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    if (!ctx.importsPackage('kafkajs')) return out;
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      if (name !== 'subscribe' && name !== 'send' && name !== 'sendBatch') continue;
      const line = ctx.nameLine(callee);
      const proven = roleOf(ctx, callee.getExpression());
      const arg = call.getArguments()[0];
      const obj = ctx.objectOf(arg);
      if (obj === undefined) { if (proven !== null) ctx.claimed.add(call); continue; }
      if (name === 'sendBatch') {
        if (proven?.role !== 'producer') continue;
        const tm = ctx.prop(obj, 'topicMessages');
        const arr = tm?.value === undefined ? undefined : ctx.arrayOf(tm.value);
        if (arr === undefined) { out.push(makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: null }, { confidence: 'UNPROVEN', reason: 'dynamic-path' })); continue; }
        for (const el of arr.getElements()) {
          const o = Node.isSpreadElement(el) ? undefined : ctx.objectOf(el);
          const t = o === undefined ? null : ctx.strOf(ctx.prop(o, 'topic')?.value);
          out.push(t === null
            ? makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: null }, { confidence: 'UNPROVEN', reason: 'dynamic-path' })
            : makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: t }));
        }
        continue;
      }
      const topics = topicsOf(ctx, obj, name === 'subscribe' ? ['topic', 'topics'] : ['topic']);
      if (topics === null) { if (proven !== null) out.push(makeItem(proven.role === 'consumer' ? 'message-consumer' : 'message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: null }, { confidence: 'UNPROVEN', reason: 'dynamic-path' })); continue; }
      const wantRole: Role = name === 'subscribe' ? 'consumer' : 'producer';
      if (proven !== null) {
        if (proven.role !== wantRole) continue;
        ctx.claimed.add(call);
        const g = wantRole === 'consumer' ? groupOf(ctx, proven.creation) : { group: null, dynamic: false };
        for (const t of topics) {
          if (wantRole === 'consumer') {
            if (t.name === null) out.push(makeItem('message-consumer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: null, group: g.group }, { confidence: 'UNPROVEN', reason: 'dynamic-path' }));
            else out.push(makeItem('message-consumer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: t.name, group: g.group }, g.dynamic ? { confidence: 'REVIEW', reason: 'partial-path' } : {}));
          } else if (t.name === null) out.push(makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: null }, { confidence: 'UNPROVEN', reason: 'dynamic-path' }));
          else out.push(makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: t.name }));
        }
        continue;
      }
      // Not proven: report only a literal topic on a file that imports kafkajs.
      const unprovenOpts = { confidence: 'UNPROVEN', reason: 'unproven-receiver' } as const;
      const recv = unwrapExpression(callee.getExpression());
      if (ctx.symbolOf(recv) !== null && ctx.symbolOf(recv)!.module !== 'kafkajs') continue;
      for (const t of topics) {
        if (t.name === null) continue;
        if (wantRole === 'consumer') out.push(makeItem('message-consumer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: t.name }, unprovenOpts));
        else out.push(makeItem('message-producer', 'kafkajs', ctx.file, line, { destinationKind: 'topic', destination: t.name }, unprovenOpts));
      }
    }
    return out;
  },
};
