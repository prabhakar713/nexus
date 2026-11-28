# kafka-cron-service: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. kafkajs consumer and producer, amqplib consumer and producers, node-cron jobs and one `setInterval`. Command: `nexus inventory <dir>`.

Instance tracking used (table-driven, SPEC F1 section 5): `new Kafka(...)` -> `.consumer({groupId})` / `.producer()`; `amqp.connect(...)` -> `.createChannel()`. The consumer item is placed at the `subscribe` call; its `group` comes from the `consumer({ groupId })` creation in the same file.

| id | category | kind | conf | reason | file:line | attrs |
|---|---|---|---|---|---|---|
| INV-001 | message-consumer | amqplib | SAFE | | src/amqp.js:7 | destinationKind queue, destination `ledger.events`, group null, routingKey null |
| INV-002 | message-consumer | kafkajs | SAFE | | src/consumer.js:8 | destinationKind topic, destination `payments.settled`, group `payments-settlement` |
| INV-003 | message-producer | amqplib | SAFE | | src/amqp.js:8 | queue `ledger.audit` (`sendToQueue`) |
| INV-004 | message-producer | amqplib | SAFE | | src/amqp.js:9 | destinationKind exchange, destination `ledger.exchange`, routingKey `ledger.created` (`publish`) |
| INV-005 | message-producer | kafkajs | SAFE | | src/producer.js:8 | topic `payments.initiated` |
| INV-006 | scheduled-job | node-cron | SAFE | | src/jobs.js:3 | schedule `0 2 * * *`, name null, intervalMs null |
| INV-007 | scheduled-job | node-cron | SAFE | | src/jobs.js:7 | schedule `*/5 * * * *` |
| INV-008 | scheduled-job | timer-interval | **REVIEW** | timer-based-job | src/jobs.js:9 | schedule null, intervalMs 60000 (a number literal is allowed) |
| INV-009 | env-var | process-env | SAFE | | src/amqp.js:4 | `AMQP_URL` |
| INV-010 | env-var | process-env | SAFE | | src/consumer.js:3 | `KAFKA_BROKER` |
| INV-011 | env-var | process-env | SAFE | | src/producer.js:3 | `KAFKA_BROKER` (one item per site, so the name repeats) |
| INV-012 | entry-point | main | SAFE | | package.json:4 | target `src/consumer.js`, exists true |

Totals: 12 items; SAFE 11, REVIEW 1, UNPROVEN 0; `summary.byCategory`: message-consumer 2, message-producer 3, scheduled-job 3, env-var 3, entry-point 1, others 0; `summary.envVarNames` = `["AMQP_URL","KAFKA_BROKER"]`; `files.total` 4; verdict `FINDINGS`, `complete` true; exit 0; with `--fail-on review` exit **1**.

Must NOT appear: items for `consumer.run`, `consumer.connect`, `assertQueue`, `createChannel`, `new Kafka`, or the broker list. `service.kind` is `service` (consumers and jobs exist), so no `public-export` items even though `producer.js` has `module.exports`.
