/**
 * Reliability, Retry with Exponential Backoff & Bounded Execution Pool (Task 10 Phases 8 & 11).
 *
 * Distinguishes transient infrastructure failures from application failures,
 * refuses to retry non-idempotent operations, honors AbortSignal cancellation,
 * and bounds concurrent job execution.
 */

export type FailureClass = 'transient-infrastructure' | 'application-failure' | 'cancelled';

export function classifyFailure(err: unknown): FailureClass {
  const msg = err instanceof Error ? err.message : String(err);
  if (/abort|cancel/i.test(msg)) return 'cancelled';
  if (/ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|429|503|rate limit/i.test(msg)) {
    return 'transient-infrastructure';
  }
  return 'application-failure';
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  idempotent?: boolean;
  signal?: AbortSignal;
}

/**
 * Execute an operation with exponential backoff + jitter on transient infrastructure failures.
 * Never retries non-idempotent operations (`idempotent === false`) or application failures.
 */
export async function runWithRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const maxAttempts = opts.idempotent === false ? 1 : Math.max(1, opts.maxAttempts ?? 3);
  const baseDelayMs = Math.max(1, opts.baseDelayMs ?? 50);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 2000);
  const useJitter = opts.jitter !== false;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted) {
      throw new Error('Operation cancelled via AbortSignal');
    }
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const cls = classifyFailure(err);
      if (cls !== 'transient-infrastructure' || attempt >= maxAttempts) {
        throw err;
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delay = useJitter ? Math.max(1, Math.floor(exp * (0.5 + Math.random() * 0.5))) : exp;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delay);
        opts.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('Operation cancelled via AbortSignal'));
        }, { once: true });
      });
    }
  }
  throw lastError;
}

export class BoundedExecutionPool {
  private readonly maxConcurrency: number;

  constructor(maxConcurrency = 4) {
    this.maxConcurrency = Math.max(1, Math.floor(maxConcurrency));
  }

  async runAll<T>(tasks: Array<(signal?: AbortSignal) => Promise<T>>, signal?: AbortSignal): Promise<T[]> {
    const results: T[] = new Array(tasks.length);
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        if (signal?.aborted) {
          throw new Error('Pool execution cancelled via AbortSignal');
        }
        const idx = nextIndex++;
        if (idx >= tasks.length) return;
        results[idx] = await tasks[idx](signal);
      }
    };

    const workers = Array.from({ length: Math.min(this.maxConcurrency, tasks.length) }, () => worker());
    await Promise.all(workers);
    return results;
  }
}
