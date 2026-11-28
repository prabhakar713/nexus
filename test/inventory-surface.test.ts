import { describe, it, expect } from 'vitest';
import { attrsOf, docOf, expectItem, find, itemsOf, makeDir } from './inventory-helpers.js';

/**
 * Messaging (kafkajs, amqplib, ibmmq, node-rdkafka), jobs (node-cron, agenda, bull, timers), clients (datastore, cache, http), env var names, and unresolved
 * dynamic loading (T41, SPEC 1.4 and 1.6). Generated services; semantic assertions.
 */
const KAFKA = "const { Kafka } = require('kafkajs');\nconst kafka = new Kafka({ brokers: [process.env.B] });\n";

describe('kafkajs', () => {
  it('consumer subscribe (topic and topics), group from consumer({ groupId }), producer send and sendBatch', () => {
    const items = itemsOf({
      'src/k.js': `${KAFKA}const consumer = kafka.consumer({ groupId: 'g1' });\nconst producer = kafka.producer();\nasync function main() {\n  await consumer.subscribe({ topic: 't.one', fromBeginning: true });\n  await consumer.subscribe({ topics: ['t.two', 't.three'] });\n  await producer.send({ topic: 'p.one', messages: [] });\n  await producer.sendBatch({ topicMessages: [{ topic: 'p.two', messages: [] }, { topic: 'p.three', messages: [] }] });\n}\n`,
    });
    expect(find(items, { category: 'message-consumer' }).map((i) => [i.line, attrsOf(i).destination, attrsOf(i).group, attrsOf(i).destinationKind])).toEqual([
      [6, 't.one', 'g1', 'topic'], [7, 't.three', 'g1', 'topic'], [7, 't.two', 'g1', 'topic'],
    ]);
    expect(find(items, { category: 'message-producer' }).map((i) => [i.line, attrsOf(i).destination])).toEqual([[8, 'p.one'], [9, 'p.three'], [9, 'p.two']]);
    expect(find(items, { category: 'message-consumer', confidence: 'SAFE' })).toHaveLength(3);
  });

  it('a dynamic topic is UNPROVEN dynamic-path; a dynamic group is REVIEW partial-path', () => {
    const items = itemsOf({
      'src/k.js': `${KAFKA}const c = kafka.consumer({ groupId: process.env.GROUP });\nc.subscribe({ topic: name });\nc.subscribe({ topic: 'fixed' });\nconst p = kafka.producer();\np.send({ topic: pick() });\n`,
    });
    expectItem(items, { category: 'message-consumer', confidence: 'UNPROVEN', reason: 'dynamic-path', attrs: { destination: null } });
    expectItem(items, { category: 'message-consumer', confidence: 'REVIEW', reason: 'partial-path', attrs: { destination: 'fixed', group: null } });
    expectItem(items, { category: 'message-producer', confidence: 'UNPROVEN', reason: 'dynamic-path' });
  });

  it('an unproven receiver with a literal topic in a file that imports kafkajs is UNPROVEN unproven-receiver; elsewhere nothing', () => {
    const items = itemsOf({
      'src/k.js': "const { Kafka } = require('kafkajs');\nfunction go(consumer, producer) {\n  consumer.subscribe({ topic: 'loose.in' });\n  producer.send({ topic: 'loose.out', messages: [] });\n}\n",
      'src/other.js': "function go(socket) { socket.send({ topic: 'not-kafka' }); }\n",
    });
    expectItem(items, { category: 'message-consumer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'loose.in' } });
    expectItem(items, { category: 'message-producer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'loose.out' } });
    expect(find(items, { file: 'src/other.js' })).toEqual([]);
  });

  it('ES import, and a topic held in a const', () => {
    const items = itemsOf({ 'src/k.ts': "import { Kafka } from 'kafkajs';\nconst TOPIC = 'orders.created';\nconst kafka = new Kafka({ brokers: [] });\nconst c = kafka.consumer({ groupId: 'orders' });\nawait c.subscribe({ topic: TOPIC });\n" });
    expectItem(items, { category: 'message-consumer', confidence: 'SAFE', attrs: { destination: 'orders.created', group: 'orders' } });
  });

  it('a secret-like topic segment is redacted and REVIEW', () => {
    const items = itemsOf({ 'src/k.js': `${KAFKA}kafka.producer().send({ topic: 'events.Ab12Cd34Ef56Gh78Ij90Kl12Mn34' });\n` });
    expectItem(items, { category: 'message-producer', confidence: 'REVIEW', reason: 'redacted-literal', attrs: { destination: 'events.{redacted}' } });
  });
});

describe('amqplib', () => {
  const HEAD = "const amqp = require('amqplib');\n";
  it('consume, sendToQueue, publish (exchange and default exchange)', () => {
    const items = itemsOf({
      'src/a.js': `${HEAD}async function main() {\n  const conn = await amqp.connect(process.env.AMQP_URL);\n  const ch = await conn.createChannel();\n  await ch.consume('q.in', handle);\n  ch.sendToQueue('q.out', Buffer.from('x'));\n  ch.publish('ex.main', 'rk.created', Buffer.from('x'));\n  ch.publish('', 'q.direct', Buffer.from('x'));\n  const cc = await conn.createConfirmChannel();\n  cc.sendToQueue('q.confirm', Buffer.from('x'));\n}\n`,
    });
    expect(find(items, { category: 'message-consumer' }).map((i) => [i.line, attrsOf(i).destinationKind, attrsOf(i).destination])).toEqual([[5, 'queue', 'q.in']]);
    expect(find(items, { category: 'message-producer' }).map((i) => [i.line, attrsOf(i).destinationKind, attrsOf(i).destination, attrsOf(i).routingKey])).toEqual([
      [6, 'queue', 'q.out', null], [7, 'exchange', 'ex.main', 'rk.created'], [8, 'queue', 'q.direct', null], [10, 'queue', 'q.confirm', null],
    ]);
    expect(find(items, { category: 'message-producer', confidence: 'SAFE' })).toHaveLength(4);
  });

  it('promise chain and ES import', () => {
    const items = itemsOf({ 'src/a.ts': "import amqp from 'amqplib';\nconst ch = await (await amqp.connect('x')).createChannel();\nawait ch.consume('q', h);\n" });
    expectItem(items, { category: 'message-consumer', confidence: 'SAFE', attrs: { destination: 'q', destinationKind: 'queue' } });
  });

  it('callback API channels (parameters) are UNPROVEN unproven-receiver; a dynamic queue is UNPROVEN dynamic-path', () => {
    const items = itemsOf({
      'src/a.js': `${HEAD}function onChannel(ch) { ch.consume('cb.queue', h); ch.sendToQueue('cb.out', b); }\nasync function d(conn) {\n  const ch = await conn.createChannel();\n  ch.consume(name, h);\n}\n`,
    });
    expectItem(items, { category: 'message-consumer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'cb.queue' } });
    expectItem(items, { category: 'message-producer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'cb.out' } });
  });

  it('files that do not import amqplib produce nothing for consume/publish', () => {
    const items = itemsOf({ 'src/a.js': "function f(bus) { bus.consume('q', h); bus.publish('x', 'y', z); }\n" });
    expect(find(items, { category: 'message-consumer' })).toEqual([]);
    expect(find(items, { category: 'message-producer' })).toEqual([]);
  });
});

describe('ibmmq (best effort, second-hand)', () => {
  const HEAD = "const mq = require('ibmmq');\nconst MQC = mq.MQC;\n";
  it('role from the open options: INPUT is a consumer, OUTPUT is a producer', () => {
    const items = itemsOf({
      'src/m.js': `${HEAD}function open(hConn) {\n  const odIn = new mq.MQOD();\n  odIn.ObjectName = 'DEV.QUEUE.1';\n  odIn.ObjectType = MQC.MQOT_Q;\n  mq.Open(hConn, odIn, MQC.MQOO_INPUT_AS_Q_DEF, cb);\n  const odOut = new mq.MQOD();\n  odOut.ObjectName = 'DEV.QUEUE.2';\n  mq.Open(hConn, odOut, MQC.MQOO_OUTPUT, cb);\n}\n`,
    });
    expectItem(items, { category: 'message-consumer', kind: 'ibmmq', confidence: 'SAFE', attrs: { destinationKind: 'queue', destination: 'DEV.QUEUE.1' } });
    expectItem(items, { category: 'message-producer', kind: 'ibmmq', confidence: 'SAFE', attrs: { destinationKind: 'queue', destination: 'DEV.QUEUE.2' } });
    expect(find(items, { kind: 'ibmmq' })).toHaveLength(2);
  });

  it('an object descriptor with no readable role gives both roles, UNPROVEN unproven-receiver', () => {
    const items = itemsOf({ 'src/m.js': `${HEAD}const od = new mq.MQOD();\nod.ObjectName = 'Q.UNKNOWN';\nmq.Open(h, od, someOptions, cb);\n` });
    expectItem(items, { category: 'message-consumer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'Q.UNKNOWN' } });
    expectItem(items, { category: 'message-producer', confidence: 'UNPROVEN', reason: 'unproven-receiver', attrs: { destination: 'Q.UNKNOWN' } });
  });

  it('a subscription descriptor is a consumer of a topic; a dynamic name is UNPROVEN dynamic-path; connection details are never read', () => {
    const items = itemsOf({ 'src/m.js': `${HEAD}const sd = new mq.MQSD();\nsd.ObjectString = 'dev/topic/1';\nconst od = new mq.MQOD();\nod.ObjectName = qname;\nconst cd = new mq.MQCD();\ncd.ConnectionName = 'host.invalid(1414)';\n` });
    expectItem(items, { category: 'message-consumer', attrs: { destinationKind: 'topic', destination: 'dev/topic/1' }, confidence: 'SAFE' });
    expect(find(items, { kind: 'ibmmq', confidence: 'UNPROVEN', reason: 'dynamic-path' }).length).toBeGreaterThan(0);
    expect(JSON.stringify(items)).not.toContain('host.invalid');
  });
});

describe('node-rdkafka (best effort, second-hand)', () => {
  const HEAD = "const Kafka = require('node-rdkafka');\n";
  it('consumer with group.id and subscribe, producer produce', () => {
    const items = itemsOf({
      'src/r.js': `${HEAD}const consumer = new Kafka.KafkaConsumer({ 'group.id': 'rd-group', 'metadata.broker.list': process.env.B }, {});\nconsumer.subscribe(['rd.a', 'rd.b']);\nconst producer = new Kafka.Producer({ 'metadata.broker.list': process.env.B });\nproducer.produce('rd.out', null, Buffer.from('x'));\n`,
    });
    expect(find(items, { category: 'message-consumer' }).map((i) => [attrsOf(i).destination, attrsOf(i).group, i.confidence])).toEqual([['rd.a', 'rd-group', 'SAFE'], ['rd.b', 'rd-group', 'SAFE']]);
    expectItem(items, { category: 'message-producer', kind: 'node-rdkafka', confidence: 'SAFE', attrs: { destination: 'rd.out' } });
  });

  it('streams and unproven receivers', () => {
    const items = itemsOf({
      'src/r.js': `${HEAD}Kafka.createReadStream({ 'group.id': 'sg' }, {}, { topics: ['s.in'] });\nKafka.createWriteStream({}, {}, { topic: 's.out' });\nfunction x(c, p) { c.subscribe(['u.in']); p.produce('u.out', null, b); }\n`,
    });
    expectItem(items, { category: 'message-consumer', attrs: { destination: 's.in', group: 'sg' }, confidence: 'SAFE' });
    expectItem(items, { category: 'message-producer', attrs: { destination: 's.out' }, confidence: 'SAFE' });
    expectItem(items, { category: 'message-consumer', attrs: { destination: 'u.in' }, confidence: 'UNPROVEN', reason: 'unproven-receiver' });
    expectItem(items, { category: 'message-producer', attrs: { destination: 'u.out' }, confidence: 'UNPROVEN', reason: 'unproven-receiver' });
  });
});

describe('jobs', () => {
  it('node-cron schedule (require, ES default, named import); a dynamic expression is UNPROVEN', () => {
    const items = itemsOf({
      'src/j.js': "const cron = require('node-cron');\ncron.schedule('0 2 * * *', () => {});\ncron.schedule(expr, () => {});\n",
      'src/k.ts': "import cron, { schedule } from 'node-cron';\ncron.schedule('*/10 * * * *', f);\nschedule('0 0 1 * *', f);\n",
    });
    expect(find(items, { category: 'scheduled-job', kind: 'node-cron' }).map((i) => [i.file, i.line, attrsOf(i).schedule, i.confidence])).toEqual([
      ['src/j.js', 2, '0 2 * * *', 'SAFE'], ['src/j.js', 3, null, 'UNPROVEN'], ['src/k.ts', 2, '*/10 * * * *', 'SAFE'], ['src/k.ts', 3, '0 0 1 * *', 'SAFE'],
    ]);
  });

  it('setInterval is REVIEW timer-based-job with intervalMs; setTimeout and a shadowed setInterval are nothing', () => {
    const items = itemsOf({
      'src/t.js': "setInterval(() => {}, 60000);\nsetInterval(tick, ms);\nsetTimeout(() => {}, 10);\nfunction local() { function setInterval() {} setInterval(1, 2); }\n",
    });
    expect(find(items, { category: 'scheduled-job' }).map((i) => [i.kind, i.confidence, i.reason, i.line, attrsOf(i).intervalMs])).toEqual([
      ['timer-interval', 'REVIEW', 'timer-based-job', 1, 60000], ['timer-interval', 'REVIEW', 'timer-based-job', 2, null],
    ]);
  });

  it('agenda define, every and schedule', () => {
    const items = itemsOf({ 'src/a.js': "const Agenda = require('agenda');\nconst agenda = new Agenda({ db: { address: process.env.M } });\nagenda.define('send-email', async () => {});\nagenda.every('5 minutes', 'send-email');\nagenda.schedule('tomorrow at noon', 'report');\n" });
    expect(find(items, { category: 'scheduled-job', kind: 'agenda' }).map((i) => [i.line, attrsOf(i).schedule, attrsOf(i).name])).toEqual([[3, null, 'send-email'], [4, '5 minutes', 'send-email'], [5, 'tomorrow at noon', 'report']]);
  });

  it('bull queues: process and repeat jobs; a queue never processed still has an item', () => {
    const items = itemsOf({
      'src/b.js': "const Queue = require('bull');\nconst mail = new Queue('mail', process.env.REDIS);\nmail.process(async (job) => {});\nconst nightly = new Queue('nightly');\nnightly.add({}, { repeat: { cron: '0 3 * * *' } });\nconst idle = new Queue('idle');\n",
    });
    expect(find(items, { category: 'scheduled-job', kind: 'bull' }).map((i) => [i.line, attrsOf(i).name, attrsOf(i).schedule])).toEqual([[3, 'mail', null], [5, 'nightly', '0 3 * * *'], [6, 'idle', null]]);
  });

  it('a package that merely has a function named schedule is not a job', () => {
    const items = itemsOf({ 'src/n.js': "const plan = { schedule(a) {} };\nplan.schedule('x');\nfunction schedule() {}\nschedule('y');\n" });
    expect(find(items, { category: 'scheduled-job' })).toEqual([]);
  });

  it('a package with only a timer job is a service (service.kind); one with only clients is not', () => {
    expect(docOf(makeDir({ 'src/t.js': 'setInterval(() => {}, 1000);\n' })).service.kind).toBe('service');
    expect(docOf(makeDir({ 'src/t.js': "const axios = require('axios'); axios.get('/x');\n" })).service.kind).toBe('unknown');
  });
});

describe('clients: datastore, cache, http (names only)', () => {
  it('the first construction or call site per package and file', () => {
    const items = itemsOf({
      'src/c.js': "const { Pool } = require('pg');\nconst Redis = require('ioredis');\nconst mongoose = require('mongoose');\nconst pool = new Pool({ connectionString: process.env.DB });\nconst pool2 = new Pool();\nconst r = new Redis();\nmongoose.connect(process.env.MONGO);\n",
    });
    expect(find(items, { category: 'datastore-client' }).map((i) => [i.kind, i.line, attrsOf(i).package, attrsOf(i).flavor])).toEqual([['pg', 4, 'pg', 'postgres'], ['mongoose', 7, 'mongoose', 'mongodb']]);
    expect(find(items, { category: 'cache-client' }).map((i) => [i.kind, i.line, attrsOf(i).flavor])).toEqual([['ioredis', 6, 'redis']]);
  });

  it('a package imported but never used at a recognised site is REVIEW import-only at the import line', () => {
    const items = itemsOf({ 'src/c.js': "const x = 1;\nconst mysql = require('mysql2/promise');\nimport_unused;\n" });
    expectItem(items, { category: 'datastore-client', kind: 'mysql2', confidence: 'REVIEW', reason: 'import-only', line: 2, attrs: { package: 'mysql2', flavor: 'mysql' } });
  });

  it('the flavor table', () => {
    const table: Array<[string, string, string]> = [
      ['pg', 'datastore-client', 'postgres'], ['mysql', 'datastore-client', 'mysql'], ['mongodb', 'datastore-client', 'mongodb'], ['oracledb', 'datastore-client', 'oracle'],
      ['mssql', 'datastore-client', 'mssql'], ['tedious', 'datastore-client', 'mssql'], ['ibm_db', 'datastore-client', 'db2'], ['knex', 'datastore-client', 'other'],
      ['typeorm', 'datastore-client', 'other'], ['sequelize', 'datastore-client', 'other'], ['redis', 'cache-client', 'redis'], ['memcached', 'cache-client', 'memcached'],
    ];
    for (const [pkg, category, flavor] of table) {
      const items = itemsOf({ 'src/c.js': `const m = require('${pkg}');\n` });
      expectItem(items, { category: category as 'datastore-client', kind: pkg, attrs: { package: pkg, flavor } });
    }
  });

  it('http clients: method, urlSource and env var name; never a URL', () => {
    const items = itemsOf({
      'src/h.js': "const axios = require('axios');\nconst got = require('got');\naxios.get('https://api.invalid/x');\naxios.post(process.env.FX + '/rate', body);\nconst base = process.env.BASE;\ngot(`${process.env.GOT_URL}/y`);\naxios.put(buildUrl(), b);\n",
    });
    expect(find(items, { category: 'http-client', kind: 'axios' }).map((i) => [i.line, attrsOf(i).method, attrsOf(i).urlSource, attrsOf(i).envVar])).toEqual([[3, 'GET', 'literal', null]]);
    expect(JSON.stringify(items)).not.toContain('api.invalid');
    expectItem(items, { category: 'http-client', kind: 'got', attrs: { urlSource: 'env', envVar: 'GOT_URL' } });
  });

  it('global fetch (F1-A46: a shadowed fetch yields nothing), node-fetch import, node http request', () => {
    const items = itemsOf({
      'src/f.js': "async function a() { return fetch('https://x.invalid/a'); }\nasync function b() { return fetch(process.env.U); }\nasync function c(u) { return fetch(u); }\n",
      'src/shadow.js': "function fetch() { return 1; }\nfetch('/local');\n",
      'src/param.js': "function run(fetch) { return fetch('/p'); }\n",
      'src/nf.js': "import fetch from 'node-fetch';\nawait fetch(process.env.NF_URL);\n",
      'src/http.js': "const https = require('https');\nhttps.request({ host: 'x' }, cb);\nhttps.createServer();\n",
    });
    expect(find(items, { category: 'http-client', file: 'src/f.js' }).map((i) => [i.kind, attrsOf(i).urlSource])).toEqual([['fetch', 'literal']]);
    expect(find(items, { category: 'http-client', file: 'src/shadow.js' })).toEqual([]);
    expect(find(items, { category: 'http-client', file: 'src/param.js' })).toEqual([]);
    expectItem(items, { category: 'http-client', kind: 'node-fetch', attrs: { urlSource: 'env', envVar: 'NF_URL' } });
    expect(find(items, { category: 'http-client', file: 'src/http.js' }).map((i) => i.kind)).toEqual(['node-http']);
  });

  it('a client recognised only through its import binding, not by name', () => {
    const items = itemsOf({ 'src/n.js': "const axios = { get() {} };\naxios.get('/x');\nconst pg = require('./pg');\nnew pg.Pool();\n" });
    expect(find(items, { category: 'http-client' })).toEqual([]);
    expect(find(items, { category: 'datastore-client' })).toEqual([]);
  });
});

describe('environment variable names', () => {
  it('every static shape: dot, bracket, destructuring (with defaults), in, aliases; hasDefault only for || ?? and destructuring defaults', () => {
    const items = itemsOf({
      'src/e.js': [
        'const a = process.env.A;',
        "const b = process.env['B'];",
        'const c = process.env["C"];',
        "const d = process.env.D || 'x';",
        'const e = process.env.E ?? 9;',
        "const { F, G = 'y' } = process.env;",
        "const has = 'H' in process.env;",
        'const env = process.env;',
        'const i = env.I;',
        'const { env: env2 } = process;',
        'const j = env2.J;',
        'const k = process.env.K && 1;',
        '',
      ].join('\n'),
    });
    const names = find(items, { category: 'env-var' }).map((i) => [attrsOf(i).name, attrsOf(i).hasDefault]);
    expect(names).toEqual([['A', false], ['B', false], ['C', false], ['D', true], ['E', true], ['F', false], ['G', true], ['H', false], ['I', false], ['J', false], ['K', false]]);
    expect(find(items, { category: 'env-var', confidence: 'SAFE' })).toHaveLength(11);
  });

  it('sensitiveName follows the name pattern; the default value is never output', () => {
    const items = itemsOf({ 'src/e.js': "const t = process.env.API_TOKEN || 'hunter2-FAKE';\nconst p = process.env.PASSWORD;\nconst k = process.env.PRIVATE_KEY;\nconst ok = process.env.PORT;\nconst a = process.env.AUTH_URL;\nconst c = process.env.TLS_CERT;\n" });
    expect(find(items, { category: 'env-var' }).map((i) => [attrsOf(i).name, attrsOf(i).sensitiveName])).toEqual([
      ['API_TOKEN', true], ['PASSWORD', true], ['PRIVATE_KEY', true], ['PORT', false], ['AUTH_URL', true], ['TLS_CERT', true],
    ]);
    expect(JSON.stringify(items)).not.toContain('hunter2');
  });

  it('computed access is UNPROVEN computed-property with name null and hasDefault null; whole-object use is UNPROVEN env-object-escape', () => {
    const items = itemsOf({
      'src/e.js': "const x = process.env[name];\nconst keys = Object.keys(process.env);\nrun(process.env);\nconst copy = { ...process.env };\nconst ok = process.env.OK;\n",
    });
    expect(find(items, { category: 'env-var', confidence: 'UNPROVEN' }).map((i) => [i.reason, i.line, attrsOf(i).name, attrsOf(i).hasDefault])).toEqual([
      ['computed-property', 1, null, null], ['env-object-escape', 2, null, null], ['env-object-escape', 3, null, null], ['env-object-escape', 4, null, null],
    ]);
    expectItem(items, { category: 'env-var', attrs: { name: 'OK' }, confidence: 'SAFE' });
  });

  it('import.meta.env, Deno.env and a local variable named process or env are ignored', () => {
    const items = itemsOf({
      'src/e.mjs': "const a = import.meta.env.VITE_X;\nconst b = Deno.env.get('D');\n",
      'src/l.js': "function f(process) { return process.env.SHADOWED; }\nconst env = { Z: 1 };\nenv.Z;\n",
    });
    expect(find(items, { category: 'env-var' })).toEqual([]);
  });

  it('a name that is not an identifier is not emitted as a name; items repeat per site', () => {
    const items = itemsOf({ 'src/a.js': "process.env.SAME;\n", 'src/b.js': "process.env.SAME;\nprocess.env['not valid'];\n" });
    expect(find(items, { category: 'env-var', attrs: { name: 'SAME' } })).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain('not valid');
    expectItem(items, { category: 'env-var', confidence: 'REVIEW', reason: 'redacted-literal', file: 'src/b.js', line: 2, attrs: { name: null } });
  });
});

describe('unresolved dynamic loading', () => {
  it('dynamic require, createRequire result, dynamic import(), relative-looking arguments', () => {
    const items = itemsOf({
      'src/u.js': "const n = process.argv[2];\nrequire(n);\nrequire('./plugins/' + n);\nconst { createRequire } = require('module');\nconst req = createRequire(__filename);\nreq(n);\nimport(n);\nimport('./static.js');\nrequire('./static');\nrequire(`./t/${n}`);\n",
    });
    expect(find(items, { category: 'unresolved' }).map((i) => [i.kind, i.reason, i.confidence, i.line])).toEqual([
      ['dynamic-require', 'dynamic-require', 'UNPROVEN', 2], ['dynamic-require', 'dynamic-require', 'UNPROVEN', 3], ['dynamic-require', 'dynamic-require', 'UNPROVEN', 6],
      ['dynamic-import', 'dynamic-import', 'UNPROVEN', 7], ['dynamic-require', 'dynamic-require', 'UNPROVEN', 10],
    ]);
    for (const i of find(items, { category: 'unresolved' })) expect(attrsOf(i)).toEqual({});
  });

  it('eval-like: eval, Function, new Function, vm.runInContext, new vm.Script', () => {
    const items = itemsOf({ 'src/u.js': "const vm = require('vm');\neval(code);\nFunction('a', 'return a')(1);\nnew Function('return 1');\nvm.runInNewContext(src);\nnew vm.Script(src);\nconst safe = JSON.parse(s);\n" });
    expect(find(items, { category: 'unresolved', kind: 'eval-like', reason: 'eval-like', confidence: 'UNPROVEN' }).map((i) => i.line)).toEqual([2, 3, 4, 5, 6]);
  });

  it('a local function named require or eval is not the global one', () => {
    const items = itemsOf({ 'src/u.js': "function load(require, eval) { require(x); eval(y); }\n" });
    expect(find(items, { category: 'unresolved' })).toEqual([]);
  });

  it('static require and import give no item and a literal in an unresolved item is never output', () => {
    const items = itemsOf({ 'src/u.js': "require('fs');\nimport('path');\nrequire('./secret-' + process.env.WHICH);\n" });
    expect(find(items, { category: 'unresolved' })).toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain('secret-');
  });
});
