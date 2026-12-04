#!/usr/bin/env node
/**
 * WS0.2 Deterministic Synthetic Stress Fixture Generator (Profiles A..E).
 * Usage: node scripts/gen-fixture.mjs --profile C --out /tmp/fx-c
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const profile = getArg('--profile', 'A').toUpperCase();
const outDir = path.resolve(getArg('--out', `/tmp/nexus-fixture-${profile.toLowerCase()}`));

const PROFILES = {
  A: { nodeMajor: 16, deps: 60, routes: 24, topics: 0, workspaces: 0, ts: false, native: false },
  B: { nodeMajor: 18, deps: 320, routes: 105, topics: 0, workspaces: 0, ts: true, native: false },
  C: { nodeMajor: 18, deps: 520, routes: 40, topics: 55, workspaces: 0, ts: true, native: false },
  D: { nodeMajor: 16, deps: 1020, routes: 60, topics: 30, workspaces: 4, ts: true, native: false },
  E: { nodeMajor: 14, deps: 80, routes: 15, topics: 0, workspaces: 0, ts: false, native: true },
};

const cfg = PROFILES[profile];
if (!cfg) {
  console.error(`Unknown profile "${profile}". Expected A, B, C, D, or E.`);
  process.exit(2);
}

mkdirSync(path.join(outDir, 'src'), { recursive: true });

const dependencies = { express: '^4.18.2' };
if (cfg.topics > 0) dependencies.kafkajs = '^2.2.4';
if (cfg.native) dependencies.bcrypt = '^5.1.0';
const packagesLock = {
  '': { name: `stress-profile-${profile.toLowerCase()}`, dependencies },
};

for (let i = 1; i <= cfg.deps; i++) {
  const pkgName = `synthetic-dep-${String(i).padStart(4, '0')}`;
  dependencies[pkgName] = '^1.0.0';
  packagesLock[`node_modules/${pkgName}`] = {
    version: '1.0.0',
    ...(i % 3 === 0 ? { engines: { node: '>=16.0.0' } } : {}),
  };
}

const pkgJson = {
  name: `stress-profile-${profile.toLowerCase()}`,
  version: '1.0.0',
  engines: { node: `${cfg.nodeMajor}` },
  ...(cfg.workspaces > 0 ? { workspaces: ['packages/*'] } : {}),
  dependencies,
  ...(cfg.ts ? { devDependencies: { typescript: '^5.6.0', '@types/node': '^18.0.0' } } : {}),
};

writeFileSync(path.join(outDir, 'package.json'), JSON.stringify(pkgJson, null, 2) + '\n');
writeFileSync(path.join(outDir, 'package-lock.json'), JSON.stringify({
  name: pkgJson.name,
  lockfileVersion: 3,
  packages: packagesLock,
}, null, 2) + '\n');

const ext = cfg.ts ? 'ts' : 'js';
const routeLines = [
  cfg.ts ? "import express from 'express';" : "const express = require('express');",
  'const app = express();',
];
for (let r = 1; r <= cfg.routes; r++) {
  routeLines.push(`app.get('/api/v1/resource-${r}', (_req, res) => res.json({ ok: true }));`);
}
writeFileSync(path.join(outDir, 'src', `routes.${ext}`), routeLines.join('\n') + '\n');

if (cfg.topics > 0) {
  const kLines = [
    cfg.ts ? "import { Kafka } from 'kafkajs';" : "const { Kafka } = require('kafkajs');",
    "const kafka = new Kafka({ clientId: 'stress', brokers: ['localhost:9092'] });",
    'const consumer = kafka.consumer({ groupId: "stress-group" });',
  ];
  for (let t = 1; t <= cfg.topics; t++) {
    kLines.push(`async function sub${t}() { await consumer.subscribe({ topic: 'topic.${t}' }); }`);
  }
  writeFileSync(path.join(outDir, 'src', `kafka.${ext}`), kLines.join('\n') + '\n');
}

for (let w = 1; w <= cfg.workspaces; w++) {
  const wDir = path.join(outDir, 'packages', `svc-${w}`);
  mkdirSync(wDir, { recursive: true });
  writeFileSync(path.join(wDir, 'package.json'), JSON.stringify({ name: `@stress/svc-${w}`, version: '1.0.0' }, null, 2) + '\n');
  writeFileSync(path.join(wDir, `index.${ext}`), `export const svc${w} = ${w};\n`);
}

writeFileSync(path.join(outDir, 'expected-ground-truth.json'), JSON.stringify({
  profile,
  sourceMajor: cfg.nodeMajor,
  targetMajor: 24,
  expectedDependenciesCount: Object.keys(dependencies).length,
  expectedRoutesCount: cfg.routes,
  expectedKafkaTopicsCount: cfg.topics,
  expectedWorkspacesCount: cfg.workspaces,
}, null, 2) + '\n');

console.log(JSON.stringify({ ok: true, profile, outDir, ...cfg }, null, 2));
