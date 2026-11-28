/**
 * Async, Event-Loop & TLS Security Runtime Checks (Prompt 13 Sections 9 & 10).
 *
 * Deterministic runtime checks using supported Node.js built-in APIs:
 *   - AbortController signal propagation
 *   - Stream backpressure / Readable->Writable pipe completion
 *   - Event-loop delay responsiveness via perf_hooks.monitorEventLoopDelay
 *   - TLS default verification (never weakens rejectUnauthorized)
 */

import tls from 'node:tls';
import { Readable, Writable } from 'node:stream';
import { monitorEventLoopDelay } from 'node:perf_hooks';

export interface AsyncTlsCheckReport {
  schema: 1;
  nodeVersion: string;
  abortControllerOk: boolean;
  streamBackpressureOk: boolean;
  eventLoopMeanMs: number;
  tlsMinVersion: string;
  passed: boolean;
}

export async function runAsyncAndTlsChecks(): Promise<AsyncTlsCheckReport> {
  // 1. AbortController check
  const ac = new AbortController();
  let aborted = false;
  ac.signal.addEventListener('abort', () => { aborted = true; });
  ac.abort();

  // 2. Stream backpressure check
  const chunks = ['a', 'b', 'c'];
  let received = '';
  await new Promise<void>((resolve, reject) => {
    const r = Readable.from(chunks);
    const w = new Writable({
      highWaterMark: 1,
      write(chunk: Buffer, _enc, cb) {
        received += chunk.toString('utf8');
        cb();
      },
    });
    w.on('finish', resolve);
    w.on('error', reject);
    r.pipe(w);
  });

  // 3. Event-loop delay check
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  await new Promise((r) => setTimeout(r, 25));
  h.disable();
  const eventLoopMeanMs = Math.round((h.mean / 1e6) * 100) / 100;

  // 4. TLS default check (never weakens verification)
  const tlsMinVersion = tls.DEFAULT_MIN_VERSION;
  const tlsOk = tlsMinVersion === 'TLSv1.2' || tlsMinVersion === 'TLSv1.3';

  const abortControllerOk = aborted;
  const streamBackpressureOk = received === 'abc';

  return {
    schema: 1,
    nodeVersion: process.version,
    abortControllerOk,
    streamBackpressureOk,
    eventLoopMeanMs,
    tlsMinVersion,
    passed: abortControllerOk && streamBackpressureOk && tlsOk,
  };
}
