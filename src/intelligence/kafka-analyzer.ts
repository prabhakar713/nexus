/**
 * Deep Static Kafka & Event-Driven Architecture Analyzer.
 *
 * Inspects source files using ts-morph AST (never connects to production brokers)
 * and distinguishes between:
 *  - 'static-config' findings
 *  - 'source-code' findings
 *  - 'requires-runtime-broker' findings
 */
import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';
import { listSourceFiles, readSourceFile } from '../core/files.js';
import { newAnalysisProject } from '../core/project.js';

export type KafkaFindingKind = 'static-config' | 'source-code' | 'requires-runtime-broker';

export interface KafkaFinding {
  kind: KafkaFindingKind;
  severity: 'must-fix' | 'requires-testing' | 'recommended';
  file: string;
  line: number;
  title: string;
  recommendation: string;
}

export interface KafkaRecommendation {
  affectedClient: 'producer' | 'consumer' | 'client';
  file: string;
  line: number;
  packageName: string;
  detectedConfig: string;
  compatibilityConcern: string;
  recommendedFix: string;
  validationStrategy: string;
  automationAvailable: boolean;
}

export interface KafkaArchitectureReport {
  schema: 1;
  dir: string;
  clientsDetected: string[];
  topics: string[];
  consumerGroups: string[];
  producersCount: number;
  consumersCount: number;
  dlqDetected: boolean;
  schemaRegistryDetected: boolean;
  reconnectionConfigured: boolean;
  gracefulShutdownHooked: boolean;
  findings: KafkaFinding[];
  actionableRecommendations?: KafkaRecommendation[];
  staticAnalysisDisclaimer?: string;
}

const KAFKA_PKGS = new Set([
  'kafkajs',
  'node-rdkafka',
  '@confluentinc/kafka-javascript',
  'amqplib',
  '@kafkajs/confluent-schema-registry',
  'avsc',
]);

export async function analyzeKafkaArchitecture(dir: string): Promise<KafkaArchitectureReport> {
  const absDir = path.resolve(dir);
  const files = await listSourceFiles(absDir);
  const project = newAnalysisProject();

  const clientsDetected = new Set<string>();
  const topics = new Set<string>();
  const consumerGroups = new Set<string>();
  const findings: KafkaFinding[] = [];
  let producersCount = 0;
  let consumersCount = 0;
  let dlqDetected = false;
  let schemaRegistryDetected = false;
  let reconnectionConfigured = false;
  let hasSigtermOrSigint = false;
  let hasDisconnectOrClose = false;

  for (const rel of files) {
    const read = readSourceFile(path.join(absDir, rel));
    if (read.status !== 'ok') continue;
    const text = read.text;
    const norm = rel.replace(/\\/g, '/');

    if (!/kafka|rdkafka|amqplib|schema-registry|avsc|SIGTERM|SIGINT/i.test(text)) continue;

    const sf = project.createSourceFile('/' + norm, text, { overwrite: true });
    try {
      for (const imp of sf.getImportDeclarations()) {
        const spec = imp.getModuleSpecifierValue();
        if (KAFKA_PKGS.has(spec)) clientsDetected.add(spec);
        if (spec === '@kafkajs/confluent-schema-registry' || spec === 'avsc') schemaRegistryDetected = true;
      }

      for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const expr = call.getExpression();
        const line = call.getStartLineNumber();

        if (Node.isIdentifier(expr) && expr.getText() === 'require') {
          const arg = call.getArguments()[0];
          if (arg && Node.isStringLiteral(arg)) {
            const spec = arg.getLiteralText();
            if (KAFKA_PKGS.has(spec)) clientsDetected.add(spec);
            if (spec === '@kafkajs/confluent-schema-registry' || spec === 'avsc') schemaRegistryDetected = true;
          }
          continue;
        }

        if (Node.isPropertyAccessExpression(expr)) {
          const method = expr.getName();
          const fullExpr = expr.getText();
          if (method === 'producer' || fullExpr.endsWith('.Producer')) producersCount++;
          if (method === 'consumer' || fullExpr.endsWith('.KafkaConsumer')) consumersCount++;
          if (method === 'disconnect' || method === 'close') hasDisconnectOrClose = true;

          if ((method === 'on' || method === 'once') && fullExpr.startsWith('process.')) {
            const sigArg = call.getArguments()[0];
            if (sigArg && Node.isStringLiteral(sigArg)) {
              const sig = sigArg.getLiteralText();
              if (sig === 'SIGTERM' || sig === 'SIGINT') hasSigtermOrSigint = true;
            }
          }

          if (method === 'consumer') {
            const arg = call.getArguments()[0];
            if (arg && Node.isObjectLiteralExpression(arg)) {
              const grp = arg.getProperty('groupId');
              if (grp && Node.isPropertyAssignment(grp)) {
                const init = grp.getInitializer();
                if (init && Node.isStringLiteral(init)) consumerGroups.add(init.getLiteralText());
              }
            }
          }

          if (method === 'subscribe' || method === 'send' || method === 'sendBatch' || method === 'produce') {
            for (const lit of call.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
              const pname = lit.getName();
              if (pname === 'topic' || pname === 'topics') {
                const init = lit.getInitializer();
                if (init && Node.isStringLiteral(init)) {
                  const tName = init.getLiteralText();
                  topics.add(tName);
                  if (/dlq|dead[-_]?letter|dlt/i.test(tName)) dlqDetected = true;
                } else if (init && Node.isArrayLiteralExpression(init)) {
                  for (const el of init.getElements()) {
                    if (Node.isStringLiteral(el)) {
                      const tName = el.getLiteralText();
                      topics.add(tName);
                      if (/dlq|dead[-_]?letter|dlt/i.test(tName)) dlqDetected = true;
                    }
                  }
                }
              }
            }
            if (method === 'produce') {
              const first = call.getArguments()[0];
              if (first && Node.isStringLiteral(first)) {
                const tName = first.getLiteralText();
                topics.add(tName);
                if (/dlq|dead[-_]?letter|dlt/i.test(tName)) dlqDetected = true;
              }
            }
          }

          if (method === 'createProducer' || method === 'createConsumer') {
            // Covered
          }
        }
      }

      // Check Partitioners.LegacyPartitioner, SASL/SSL rejectUnauthorized, and retry settings
      for (const pa of sf.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
        if (pa.getName() === 'LegacyPartitioner') {
          findings.push({
            kind: 'source-code',
            severity: 'recommended',
            file: norm,
            line: pa.getStartLineNumber(),
            title: 'KafkaJS LegacyPartitioner in use',
            recommendation: 'Verify partitioning compatibility when upgrading KafkaJS; DefaultPartitioner changed between v1 and v2.',
          });
        }
      }

      for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
        const name = prop.getName();
        const line = prop.getStartLineNumber();
        if (name === 'rejectUnauthorized' && prop.getInitializer()?.getText() === 'false') {
          findings.push({
            kind: 'static-config',
            severity: 'must-fix',
            file: norm,
            line,
            title: 'TLS certificate verification disabled on messaging/client config',
            recommendation: 'Remove rejectUnauthorized: false and supply an explicit CA bundle compatible with Node 24 OpenSSL 3.5.',
          });
        }
        if (/dlq|deadLetter/i.test(name)) dlqDetected = true;
        if (name === 'retry' || name === 'sessionTimeout' || name === 'heartbeatInterval' || name === 'maxInFlightRequests') {
          reconnectionConfigured = true;
        }
      }
    } finally {
      project.removeSourceFile(sf);
    }
  }

  const gracefulShutdownHooked = hasSigtermOrSigint && hasDisconnectOrClose;
  if ((producersCount > 0 || consumersCount > 0) && !gracefulShutdownHooked) {
    findings.push({
      kind: 'source-code',
      severity: 'requires-testing',
      file: '.',
      line: 1,
      title: 'Missing graceful SIGTERM/SIGINT disconnect hook for Kafka/AMQP clients',
      recommendation: 'Register process.on("SIGTERM" | "SIGINT") handlers calling consumer.disconnect() / producer.disconnect() to avoid rebalance storms on Node 24.',
    });
  }

  if (consumersCount > 0 && !dlqDetected) {
    findings.push({
      kind: 'requires-runtime-broker',
      severity: 'recommended',
      file: '.',
      line: 1,
      title: 'No Dead-Letter Queue (DLQ/DLT) routing detected for Kafka consumers',
      recommendation: 'Verify poison-pill message handling and DLQ topic routing in staging against live brokers.',
    });
  }

  if (clientsDetected.has('node-rdkafka')) {
    findings.push({
      kind: 'requires-runtime-broker',
      severity: 'requires-testing',
      file: '.',
      line: 1,
      title: 'Native node-rdkafka addon requires Node 24 ABI rebuild and broker handshake test',
      recommendation: 'Rebuild native librdkafka bindings on Node 24 and verify SASL/SSL handshake against non-production brokers.',
    });
  }

  const clientsList = [...clientsDetected].sort();
  const primaryPkg = clientsList[0] ?? 'kafkajs';
  const actionableRecommendations: KafkaRecommendation[] = findings.map((f) => ({
    affectedClient:
      /consumer|dlq/i.test(f.title) ? 'consumer' : /producer|partitioner/i.test(f.title) ? 'producer' : 'client',
    file: f.file,
    line: f.line,
    packageName: /rdkafka/i.test(f.title) ? 'node-rdkafka' : primaryPkg,
    detectedConfig: f.title,
    compatibilityConcern: f.kind === 'requires-runtime-broker'
      ? 'Requires live non-production broker handshake & OpenSSL/ABI verification on Node 24.'
      : 'Client configuration or shutdown lifecycle compatibility risk on Node 24.',
    recommendedFix: f.recommendation,
    validationStrategy:
      f.kind === 'requires-runtime-broker'
        ? 'Test against staging Kafka broker with Node 24; static analysis cannot prove live message flow.'
        : 'Re-run static Kafka scan and verify SIGTERM/SIGINT graceful disconnect under Node 24.',
    automationAvailable: false,
  }));

  return {
    schema: 1,
    dir: absDir,
    clientsDetected: clientsList,
    topics: [...topics].sort(),
    consumerGroups: [...consumerGroups].sort(),
    producersCount,
    consumersCount,
    dlqDetected,
    schemaRegistryDetected,
    reconnectionConfigured,
    gracefulShutdownHooked,
    findings,
    actionableRecommendations,
    staticAnalysisDisclaimer:
      'Static Kafka analysis does not modify production topic configurations and cannot guarantee runtime message-flow correctness without staging broker testing.',
  };
}
