const { Kafka } = require('kafkajs');

const kafka = new Kafka({ clientId: 'synthetic', brokers: [process.env.KAFKA_BROKER] });
const producer = kafka.producer();

async function publish(payload) {
  await producer.connect();
  await producer.send({ topic: 'payments.initiated', messages: [{ value: JSON.stringify(payload) }] });
}
module.exports = { publish };
