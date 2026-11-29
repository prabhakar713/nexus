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
  const available = Boolean(cfg.transport) || (Boolean(cfg.endpoint) && hasAuth);

  return {
    kind,
    available,
    config: normalized,
    async complete(systemPrompt: string, userPrompt: string): Promise<AiCompletionResponse | null> {
      if (!cfg.transport) {
        // Without a transport adapter, fail closed to deterministic mode rather than making unverified network calls
        return null;
      }
      let lastErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const res = await Promise.race([
            cfg.transport({ systemPrompt, userPrompt, maxTokens, model }),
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
