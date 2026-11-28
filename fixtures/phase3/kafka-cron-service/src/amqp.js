const amqp = require('amqplib');

async function run() {
  const conn = await amqp.connect(process.env.AMQP_URL);
  const ch = await conn.createChannel();
  await ch.assertQueue('ledger.events');
  await ch.consume('ledger.events', (msg) => { void msg; });
  ch.sendToQueue('ledger.audit', Buffer.from('x'));
  ch.publish('ledger.exchange', 'ledger.created', Buffer.from('x'));
}
run();
