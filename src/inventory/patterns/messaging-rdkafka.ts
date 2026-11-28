import { Node, type CallExpression, type ObjectLiteralExpression } from 'ts-morph';
import { makeItem } from '../build.js';
import { shapeOf, type FileCtx } from '../context.js';
import type { PatternModule, RawItem } from '../types.js';

/**
 * node-rdkafka consumers and producers (T41, SPEC phase 3 section 1.6). BEST EFFORT and second-hand (SPEC 0.8): nothing here was confirmed against the package.
 * Shapes used: `new Kafka.KafkaConsumer(conf)` with `consumer.subscribe([topics])` and the consumer group from the conf key `'group.id'`;
 * `new Kafka.Producer(conf)` / `new Kafka.HighLevelProducer(conf)` with `producer.produce(topic, ...)`; `Kafka.createReadStream(conf, topicConf, { topics })`;
 * `Kafka.createWriteStream(conf, topicConf, { topic })`. A `subscribe([...])` or `produce('literal', ...)` on a receiver that is not proven, in a file that imports
 * node-rdkafka, is UNPROVEN `unproven-receiver`. Broker lists and credentials in the conf object are never read.
 */
function groupFromConf(ctx: FileCtx, conf: Node | undefined): { group: string | null; dynamic: boolean } {
  const obj: ObjectLiteralExpression | undefined = ctx.objectOf(conf);
  if (obj === undefined) return { group: null, dynamic: conf !== undefined };
  const p = ctx.prop(obj, 'group.id');
  if (p === undefined) return { group: null, dynamic: ctx.hasSpread(obj) };
  const g = ctx.strOf(p.value);
  return { group: g, dynamic: g === null };
}

function topicNames(ctx: FileCtx, value: Node | undefined): Array<string | null> {
  if (value === undefined) return [];
  const arr = ctx.arrayOf(value);
  const nodes = arr !== undefined ? arr.getElements() : [value];
  return nodes.map((n) => (Node.isSpreadElement(n) ? null : ctx.strOf(n)));
}

export const messagingRdkafka: PatternModule = {
  id: 'messaging-rdkafka',
  evidence: 'second-hand',
  confirmedAgainst: null,
  packages: ['node-rdkafka'],
  match(ctx: FileCtx): RawItem[] {
    const out: RawItem[] = [];
    if (!ctx.importsPackage('node-rdkafka')) return out;
    const consumer = (line: number, topic: string | null, group: { group: string | null; dynamic: boolean }, unproven: boolean): void => {
      const opts = topic === null ? ({ confidence: 'UNPROVEN', reason: 'dynamic-path' } as const) : unproven ? ({ confidence: 'UNPROVEN', reason: 'unproven-receiver' } as const) : group.dynamic ? ({ confidence: 'REVIEW', reason: 'partial-path' } as const) : {};
      out.push(makeItem('message-consumer', 'node-rdkafka', ctx.file, line, { destinationKind: 'topic', destination: topic, group: group.group }, opts));
    };
    const producer = (line: number, topic: string | null, unproven: boolean): void => {
      const opts = topic === null ? ({ confidence: 'UNPROVEN', reason: 'dynamic-path' } as const) : unproven ? ({ confidence: 'UNPROVEN', reason: 'unproven-receiver' } as const) : {};
      out.push(makeItem('message-producer', 'node-rdkafka', ctx.file, line, { destinationKind: 'topic', destination: topic }, opts));
    };
    for (const call of ctx.calls() as CallExpression[]) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const args = call.getArguments();
      const line = ctx.nameLine(callee);
      const recvSym = ctx.symbolOf(callee.getExpression());
      // module-level stream factories
      if ((name === 'createReadStream' || name === 'createWriteStream') && recvSym !== null && recvSym.module === 'node-rdkafka' && shapeOf(recvSym) === '') {
        const opt = ctx.objectOf(args[2]);
        if (name === 'createReadStream') {
          const g = groupFromConf(ctx, args[0]);
          const topics = opt === undefined ? [null] : topicNames(ctx, ctx.prop(opt, 'topics')?.value);
          for (const t of topics.length === 0 ? [null] : topics) consumer(line, t, g, false);
        } else {
          const t = opt === undefined ? null : ctx.strOf(ctx.prop(opt, 'topic')?.value);
          producer(line, t, false);
        }
        continue;
      }
      if (name !== 'subscribe' && name !== 'produce') continue;
      const shape = recvSym === null || recvSym.module !== 'node-rdkafka' ? null : shapeOf(recvSym);
      if (recvSym !== null && shape === null) continue; // a value of another package
      const isConsumer = shape === '.KafkaConsumer!' || shape === '.default.KafkaConsumer!';
      const isProducer = shape === '.Producer!' || shape === '.HighLevelProducer!' || shape === '.default.Producer!' || shape === '.default.HighLevelProducer!';
      if (name === 'subscribe') {
        if (args.length === 0) continue;
        const topics = topicNames(ctx, args[0]);
        if (isConsumer) {
          ctx.claimed.add(call);
          const g = groupFromConf(ctx, recvSym!.nodes[recvSym!.nodes.length - 1] !== undefined && Node.isNewExpression(recvSym!.nodes[recvSym!.nodes.length - 1]!) ? (recvSym!.nodes[recvSym!.nodes.length - 1] as import('ts-morph').NewExpression).getArguments()[0] : undefined);
          for (const t of topics.length === 0 ? [null] : topics) consumer(line, t, g, false);
        } else if (!isProducer && args[0] !== undefined && ctx.arrayOf(args[0]) !== undefined) {
          for (const t of topics) if (t !== null) consumer(line, t, { group: null, dynamic: false }, true);
        }
        continue;
      }
      // produce(topic, partition, message, key)
      if (args.length < 2) continue;
      const topic = ctx.strOf(args[0]);
      if (isProducer) { ctx.claimed.add(call); producer(line, topic, false); }
      else if (!isConsumer && topic !== null) producer(line, topic, true);
    }
    return out;
  },
};
