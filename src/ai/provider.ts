import { spawn } from 'node:child_process';
import { redactSecrets } from '../core/egress.js';

/**
 * Provider-Independent AI Architecture (Phase 9).
 *
 * Supports:
 *   - 'none' (default deterministic-only mode; zero network calls)
 *   - 'openai'
 *   - 'azure-openai'
 *   - 'anthropic'
 *   - 'local'
 *   - 'enterprise-hosted'
 *
 * Enforces token budgets, cost caps, timeouts, retries, privacy mode,
 * and never hardcodes credentials.
 */

export type AiProviderKind =
  | 'none'
  | 'openai'
  | 'azure-openai'
  | 'anthropic'
  | 'local'
  | 'enterprise-hosted';

export interface AiProviderConfig {
  kind: AiProviderKind;
  model?: string;
  endpoint?: string;
  /** Name of environment variable holding the API key (never store raw secret here). */
  authEnvVar?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxTokens?: number;
  maxCostUsd?: number;
  privacyMode?: 'strict' | 'redacted';
  /** Optional custom transport (used for offline testing or enterprise SDK adapters). */
  transport?: (req: AiCompletionRequest) => Promise<AiCompletionResponse>;
}

export interface AiCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  model: string;
}

export interface AiCompletionResponse {
  text: string;
  tokensUsed: number;
  estimatedCostUsd: number;
  model: string;
}

export class CostExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CostExceededError';
  }
}

export interface AiProvider {
  readonly kind: AiProviderKind;
  readonly available: boolean;
  readonly config: Required<Pick<AiProviderConfig, 'kind' | 'model' | 'timeoutMs' | 'maxRetries' | 'maxTokens' | 'maxCostUsd' | 'privacyMode'>>;
  complete(systemPrompt: string, userPrompt: string): Promise<AiCompletionResponse | null>;
}

export function createAiProvider(cfg: AiProviderConfig & { budgetUsd?: number } = { kind: 'none' }): AiProvider {
  const kind = cfg.kind ?? 'none';
  const model = cfg.model ?? (kind === 'none' ? 'deterministic-none' : 'enterprise-default');
  const timeoutMs = cfg.timeoutMs ?? 15_000;
  const maxRetries = cfg.maxRetries ?? 1;
  const maxTokens = cfg.maxTokens ?? 2048;
  const maxCostUsd = cfg.maxCostUsd ?? 0.5;
  const envBudget = process.env.NEXUS_AI_BUDGET_USD ? Number(process.env.NEXUS_AI_BUDGET_USD) : undefined;
  const cumulativeBudgetUsd = cfg.budgetUsd ?? (envBudget !== undefined && Number.isFinite(envBudget) ? envBudget : undefined);
  let spentUsd = 0;
  const privacyMode = cfg.privacyMode ?? 'strict';

  const normalized = { kind, model, timeoutMs, maxRetries, maxTokens, maxCostUsd, privacyMode };

  if (kind === 'none') {
    return {
      kind,
      available: false,
      config: normalized,
      async complete() {
        return null;
      },
    };
  }

  // Credentials are only read from environment variables by name, never hardcoded
  const hasAuth = kind === 'local' || Boolean(cfg.authEnvVar && process.env[cfg.authEnvVar]);
  const hasEndpoint = Boolean(cfg.endpoint) || kind === 'openai' || kind === 'anthropic';
  const available = Boolean(cfg.transport) || (hasEndpoint && hasAuth);
  if (cfg.endpoint) assertSafeAiEndpoint(cfg.endpoint, kind);

  const resolvedTransport = cfg.transport ?? createBuiltInHttpTransport(cfg, kind, timeoutMs);

  return {
    kind,
    available,
    config: normalized,
    async complete(systemPrompt: string, userPrompt: string): Promise<AiCompletionResponse | null> {
      if (!resolvedTransport) {
        // Without a transport adapter or valid endpoint+auth env var, fail closed to deterministic mode
        return null;
      }
      if (cumulativeBudgetUsd !== undefined && spentUsd >= cumulativeBudgetUsd) {
        throw new CostExceededError(`AI cumulative budget $${spentUsd.toFixed(4)} reached limit $${cumulativeBudgetUsd}`);
      }
      const safeSystemPrompt = redactSecrets(systemPrompt);
      const safeUserPrompt = redactSecrets(userPrompt);
      const estInputTokens = Math.ceil((safeSystemPrompt.length + safeUserPrompt.length) / 4);
      const estOutputTokens = Math.min(maxTokens, 512);
      const preCallEstimatedUsd =
        kind === 'local'
          ? 0
          : kind === 'anthropic'
            ? estimateAnthropicCostUsd(model, estInputTokens, estOutputTokens)
            : Number((((estInputTokens + estOutputTokens) / 1_000_000) * 5).toFixed(6));
      if (preCallEstimatedUsd > maxCostUsd) {
        throw new CostExceededError(`Estimated AI call cost $${preCallEstimatedUsd} exceeds maxCostUsd=${maxCostUsd}`);
      }
      if (cumulativeBudgetUsd !== undefined && spentUsd + preCallEstimatedUsd > cumulativeBudgetUsd) {
        throw new CostExceededError(
          `Estimated AI call cost $${preCallEstimatedUsd} would exceed cumulative budget $${cumulativeBudgetUsd} (spent $${spentUsd.toFixed(4)})`,
        );
      }
      let lastErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        let raceTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          const res = await Promise.race([
            resolvedTransport({ systemPrompt: safeSystemPrompt, userPrompt: safeUserPrompt, maxTokens, model }),
            new Promise<never>((_, reject) => {
              raceTimer = setTimeout(() => reject(new Error(`AI provider timeout after ${timeoutMs}ms`)), timeoutMs);
            }),
          ]);
          if (res.estimatedCostUsd > maxCostUsd) {
            throw new CostExceededError(`AI cost ${res.estimatedCostUsd} exceeded maxCostUsd=${maxCostUsd}`);
          }
          spentUsd += res.estimatedCostUsd;
          if (cumulativeBudgetUsd !== undefined && spentUsd > cumulativeBudgetUsd) {
            throw new CostExceededError(`AI cumulative budget $${spentUsd.toFixed(4)} exceeded limit $${cumulativeBudgetUsd}`);
          }
          return res;
        } catch (e) {
          if (e instanceof CostExceededError) throw e;
          lastErr = e;
        } finally {
          if (raceTimer !== undefined) clearTimeout(raceTimer);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    },
  };
}

function assertSafeAiEndpoint(endpoint: string, kind: string): void {
  const parsedUrl = new URL(endpoint);
  const host = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  const isMetadataIp = host === '169.254.169.254' || host === '100.100.100.200' || host === 'metadata.google.internal' || host.startsWith('169.254.');
  if (isMetadataIp) {
    throw new Error(`Refused AI endpoint pointing to metadata IP: ${parsedUrl.hostname}`);
  }
  if (parsedUrl.protocol !== 'https:' && !(kind === 'local' && isLoopback && parsedUrl.protocol === 'http:')) {
    throw new Error(`Refused insecure AI endpoint protocol "${parsedUrl.protocol}" for provider "${kind}"; HTTPS is required.`);
  }
}

function createBuiltInHttpTransport(
  cfg: AiProviderConfig,
  kind: Exclude<AiProviderKind, 'none'>,
  timeoutMs: number,
): ((req: AiCompletionRequest) => Promise<AiCompletionResponse>) | null {
  const apiKey = cfg.authEnvVar ? process.env[cfg.authEnvVar] : undefined;
  if (kind !== 'local' && !apiKey) {
    return null;
  }

  const endpoint =
    cfg.endpoint ??
    (kind === 'openai'
      ? 'https://api.openai.com/v1/chat/completions'
      : kind === 'anthropic'
        ? 'https://api.anthropic.com/v1/messages'
        : undefined);

  if (!endpoint) {
    return null;
  }
  assertSafeAiEndpoint(endpoint, kind);

  return async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      let body: Record<string, unknown>;

      if (kind === 'anthropic') {
        headers['x-api-key'] = apiKey ?? '';
        headers['anthropic-version'] = '2023-06-01';
        body = {
          model: req.model,
          max_tokens: req.maxTokens,
          system: req.systemPrompt,
          messages: [{ role: 'user', content: req.userPrompt }],
        };
      } else {
        if (kind === 'azure-openai') {
          headers['api-key'] = apiKey ?? '';
        } else if (apiKey) {
          headers.Authorization = `Bearer ${apiKey}`;
        }
        body = {
          model: req.model,
          max_tokens: req.maxTokens,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: req.userPrompt },
          ],
        };
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`AI provider HTTP ${response.status} (${kind})`);
      }

      const data = (await response.json()) as Record<string, unknown>;
      return parseProviderResponse(kind, req.model, data);
    } finally {
      clearTimeout(timer);
    }
  };
}

function parseProviderResponse(
  kind: Exclude<AiProviderKind, 'none'>,
  requestedModel: string,
  data: Record<string, unknown>,
): AiCompletionResponse {
  if (kind === 'anthropic') {
    const content = Array.isArray(data.content) ? data.content : [];
    const textBlock = content.find(
      (b): b is { type: string; text?: string } =>
        typeof b === 'object' && b !== null && (b as { type?: unknown }).type === 'text',
    );
    const usage = (data.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
    const inputTokens = usage.input_tokens ?? 0;
    const outputTokens = usage.output_tokens ?? 0;
    const tokensUsed = inputTokens + outputTokens;
    const model = typeof data.model === 'string' ? data.model : requestedModel;
    return {
      text: textBlock?.text ?? '',
      tokensUsed,
      estimatedCostUsd: estimateAnthropicCostUsd(model, inputTokens, outputTokens),
      model,
    };
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const first = (choices[0] ?? {}) as { message?: { content?: string }; text?: string };
  const usage = (data.usage ?? {}) as {
    total_tokens?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
  };
  const tokensUsed = usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0);
  const estimatedCostUsd = kind === 'local' ? 0 : Number(((tokensUsed / 1_000_000) * 5).toFixed(6));

  return {
    text: first.message?.content ?? first.text ?? '',
    tokensUsed,
    estimatedCostUsd,
    model: typeof data.model === 'string' ? data.model : requestedModel,
  };
}

/** Estimate Anthropic API USD cost from input/output tokens (USD per 1M tokens). */
export function estimateAnthropicCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const lower = model.toLowerCase();
  const [inRate, outRate] = lower.includes('haiku')
    ? [0.8, 4.0]
    : lower.includes('opus')
      ? [15.0, 75.0]
      : [3.0, 15.0]; // Sonnet default
  return Number((((inputTokens * inRate) + (outputTokens * outRate)) / 1_000_000).toFixed(6));
}

export interface ClaudeCliTransportOptions {
  bin?: string;
  model?: string;
  timeoutMs?: number;
}

/**
 * Build an `AiProviderConfig['transport']` adapter backed by the local `claude` CLI
 * (`claude -p --output-format json`) using `shell: false` for command-injection safety.
 */
export function createClaudeCliTransport(
  opts: ClaudeCliTransportOptions = {},
): (req: AiCompletionRequest) => Promise<AiCompletionResponse> {
  const bin = opts.bin ?? 'claude';
  const timeoutMs = opts.timeoutMs ?? 30_000;

  return (req: AiCompletionRequest): Promise<AiCompletionResponse> =>
    new Promise((resolve, reject) => {
      const model = opts.model ?? process.env.NEXUS_CLAUDE_MODEL ?? req.model;
      const args = ['-p', '-', '--output-format', 'json'];
      if (model && model !== 'enterprise-default') {
        args.push('--model', model);
      }

      let child;
      try {
        child = spawn(bin, args, { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (err) {
        reject(new Error(`Claude CLI (${bin}) failed to start: ${err instanceof Error ? err.message : String(err)}`));
        return;
      }
      let stdout = '';
      let stderr = '';
      const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`Claude CLI timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        if (stdout.length < MAX_STDOUT_BYTES) stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => { stderr += String(chunk); });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Claude CLI (${bin}) failed to start: ${err.message}`));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(`Claude CLI exited with code ${code}: ${redactSecrets(stderr.trim() || stdout.trim())}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            result?: string;
            total_cost_usd?: number;
            usage?: { input_tokens?: number; output_tokens?: number };
          };
          const inTok = parsed.usage?.input_tokens ?? 0;
          const outTok = parsed.usage?.output_tokens ?? 0;
          resolve({
            text: parsed.result ?? stdout.trim(),
            tokensUsed: inTok + outTok,
            estimatedCostUsd: parsed.total_cost_usd ?? estimateAnthropicCostUsd(model, inTok, outTok),
            model,
          });
        } catch {
          resolve({
            text: stdout.trim(),
            tokensUsed: 0,
            estimatedCostUsd: 0,
            model,
          });
        }
      });
      child.stdin.write(`${req.systemPrompt}\n\n${req.userPrompt}`);
      child.stdin.end();
    });
}
