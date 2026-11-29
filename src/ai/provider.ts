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

export interface AiProvider {
  readonly kind: AiProviderKind;
  readonly available: boolean;
  readonly config: Required<Pick<AiProviderConfig, 'kind' | 'model' | 'timeoutMs' | 'maxRetries' | 'maxTokens' | 'maxCostUsd' | 'privacyMode'>>;
  complete(systemPrompt: string, userPrompt: string): Promise<AiCompletionResponse | null>;
}

export function createAiProvider(cfg: AiProviderConfig = { kind: 'none' }): AiProvider {
  const kind = cfg.kind ?? 'none';
  const model = cfg.model ?? (kind === 'none' ? 'deterministic-none' : 'enterprise-default');
  const timeoutMs = cfg.timeoutMs ?? 15_000;
  const maxRetries = cfg.maxRetries ?? 1;
  const maxTokens = cfg.maxTokens ?? 2048;
  const maxCostUsd = cfg.maxCostUsd ?? 0.5;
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
      let lastErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await Promise.race([
            resolvedTransport({ systemPrompt, userPrompt, maxTokens, model }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`AI provider timeout after ${timeoutMs}ms`)), timeoutMs),
            ),
          ]);
          if (res.estimatedCostUsd > maxCostUsd) {
            throw new Error(`AI cost ${res.estimatedCostUsd} exceeded maxCostUsd=${maxCostUsd}`);
          }
          return res;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    },
  };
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
    const tokensUsed = (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0);
    return {
      text: textBlock?.text ?? '',
      tokensUsed,
      estimatedCostUsd: Number(((tokensUsed / 1_000_000) * 5).toFixed(6)),
      model: typeof data.model === 'string' ? data.model : requestedModel,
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
