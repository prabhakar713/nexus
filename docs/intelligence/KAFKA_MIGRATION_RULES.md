# Kafka & Event-Driven Migration Rules

**Module:** `src/intelligence/kafka-analyzer.ts` (`analyzeKafkaArchitecture`)

Supports `kafkajs`, `node-rdkafka`, `@confluentinc/kafka-javascript`, `amqplib`, `@kafkajs/confluent-schema-registry`, and `avsc`.

## Actionable Findings (`actionableRecommendations`)
Each finding identifies `affectedClient` (`producer` | `consumer` | `client`), `file`, `line`, `packageName`, `detectedConfig`, `compatibilityConcern`, `recommendedFix`, and `validationStrategy`:
- `rejectUnauthorized: false` -> supply explicit CA bundle for Node 24 OpenSSL 3.5 (`must-fix`).
- `Partitioners.LegacyPartitioner` -> approval-gated migration to `Partitioners.DefaultPartitioner` (`generateKafkaPartitionerProposal`).
- Missing `SIGTERM`/`SIGINT` disconnect hooks -> add graceful shutdown (`requires-testing`).
- Missing DLQ/DLT handling -> staging broker verification (`recommended`).
- Native `node-rdkafka` -> Node 24 ABI rebuild + broker handshake check (`requires-testing`).

> **Boundary:** Static Kafka analysis does not modify production topic configurations and cannot guarantee live message-flow correctness without staging broker testing.
