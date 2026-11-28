const { Kafka } = require('kafkajs');

const kafka = new Kafka({ clientId: 'synthetic', brokers: [process.env.KAFKA_BROKER] });
const consumer = kafka.consumer({ groupId: 'payments-settlement' });

async function main() {
  await consumer.connect();
  await consumer.subscribe({ topic: 'payments.settled', fromBeginning: false });
  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      void topic; void partition; void message;
    },
  });
}
main();
