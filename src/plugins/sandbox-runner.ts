/**
 * Isolated Plugin Execution Runner (Phase 11 Stage D).
 *
 * Runs untrusted plugin entrypoints in a separate Node.js child process with:
 *   - Stripped environment (host secrets like tokens/API keys are never passed)
 *   - V8 heap memory cap (--max-old-space-size)
 *   - Hard execution timeout (SIGTERM/SIGKILL)
 *   - Zod validation of structured JSON output
 *
 * Limitations: Node.js child-process isolation protects secrets, memory, and
 * timeouts, but does not provide kernel-level seccomp/filesystem jails without
 * an external container runtime (Docker/Kubernetes).
 */

import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { z } from 'zod';

const SandboxOutputSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
});

export interface SandboxExecutionOptions {
  timeoutMs?: number;
  maxMemoryMb?: number;
  allowedEnvKeys?: string[];
  cwd?: string;
}

export interface SandboxExecutionResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  timedOut: boolean;
  durationMs: number;
}

export async function runPluginModuleIsolated(
  entryFile: string,
  exportName: string,
  payload: unknown,
  opts: SandboxExecutionOptions = {},
): Promise<SandboxExecutionResult> {
  const timeoutMs = Math.max(100, opts.timeoutMs ?? 5_000);
  const maxMemoryMb = Math.max(32, opts.maxMemoryMb ?? 128);
  const absEntry = path.resolve(entryFile);
  const fileUrl = pathToFileURL(absEntry).href;

  const cleanEnv: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NEXUS_PLUGIN_SANDBOX: '1',
  };
  for (const k of opts.allowedEnvKeys ?? []) {
    if (process.env[k] !== undefined) cleanEnv[k] = String(process.env[k]);
  }

  const bootstrap = `
    const mod = await import(${JSON.stringify(fileUrl)});
    const fn = mod[${JSON.stringify(exportName)}] ?? mod.default?.[${JSON.stringify(exportName)}];
    if (typeof fn !== 'function') {
      process.stdout.write(JSON.stringify({ ok: false, error: 'Missing export ' + ${JSON.stringify(exportName)} }));
      process.exit(0);
    }
    try {
      const data = await fn(${JSON.stringify(payload)});
      process.stdout.write(JSON.stringify({ ok: true, data }));
    } catch (e) {
      process.stdout.write(JSON.stringify({ ok: false, error: e && e.message ? e.message : String(e) }));
    }
  `;

  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${maxMemoryMb}`, '--input-type=module', '-e', bootstrap],
      {
        cwd: opts.cwd ?? path.dirname(absEntry),
        env: cleanEnv,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.stdout.on('data', (c) => { stdout += String(c); });
    child.stderr.on('data', (c) => { stderr += String(c); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message, timedOut: false, durationMs: Date.now() - startedAt });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      if (timedOut) {
        resolve({ ok: false, error: `Plugin timed out after ${timeoutMs}ms`, timedOut: true, durationMs });
        return;
      }
      try {
        const parsed = SandboxOutputSchema.safeParse(JSON.parse(stdout.trim()));
        if (!parsed.success) {
          resolve({ ok: false, error: 'Malformed plugin JSON output', timedOut: false, durationMs });
          return;
        }
        resolve({ ...parsed.data, timedOut: false, durationMs });
      } catch {
        resolve({
          ok: false,
          error: `Plugin exited (${code}) without valid JSON: ${stderr.trim() || stdout.trim()}`,
          timedOut: false,
          durationMs,
        });
      }
    });
  });
}
