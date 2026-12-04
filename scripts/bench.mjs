#!/usr/bin/env node
/**
 * WS0.3 Benchmark Harness: measures wall time (ms) and peak RSS (MB)
 * per command on a target directory and optionally writes JSON output.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = path.join(ROOT, 'dist', 'cli', 'index.js');

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : undefined;
const positional = args.filter((a, i) => !a.startsWith('--') && i !== outIdx + 1);
const targetDir = path.resolve(positional[0] ?? path.join(ROOT, 'test/fixtures/e2e-corpus/express-node16-app'));

function measure(label, cliArgs) {
  const t0 = performance.now();
  execFileSync(process.execPath, [CLI_BIN, ...cliArgs], { cwd: ROOT, stdio: 'ignore' });
  const durationMs = Math.round((performance.now() - t0) * 100) / 100;
  const peakRssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100;
  return { label, durationMs, peakRssMb };
}

const results = [
  measure('cli-version', ['--version']),
  measure('scan', ['scan', targetDir, '--json']),
  measure('detect-cold-nocache', ['detect', targetDir, '--no-cache', '--format', 'json']),
  measure('detect-warm-cache', ['detect', targetDir, '--cache', '--format', 'json']),
  measure('intelligence-report', ['intelligence-report', targetDir, '--from', '16', '--to', '24', '--fail-on-critical', '99', '--format', 'json']),
];

const report = {
  schema: 1,
  recordedAt: new Date().toISOString(),
  nodeVersion: process.version,
  targetDir,
  results,
};

if (outFile) {
  const absOut = path.resolve(outFile);
  mkdirSync(path.dirname(absOut), { recursive: true });
  writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

console.log(JSON.stringify(report, null, 2));
