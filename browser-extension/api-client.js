/**
 * NEXUS Browser Extension API Client (MV3 + Vitest compatible).
 *
 * Enforces URL allowlisting, Bearer token auth, x-nexus-org tenant isolation,
 * request timeouts, TTL caching keyed by (serverUrl, orgId, path), and
 * structured error handling.
 */

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4310';
export const CLIENT_VERSION = '1.0.0';
export const SUPPORTED_API_MAJOR = '1';

export function validateServerUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid NEXUS server URL.');
  }
  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error('Only HTTPS or localhost/127.0.0.1 HTTP server URLs are permitted.');
  }
  return parsed.origin;
}

export class NexusExtensionApiClient {
  constructor(opts = {}) {
    this.serverUrl = validateServerUrl(opts.serverUrl ?? DEFAULT_SERVER_URL);
    this.token = opts.token ?? '';
    this.orgId = opts.orgId ?? '';
    this.timeoutMs = opts.timeoutMs ?? 8000;
    this.cacheTtlMs = opts.cacheTtlMs ?? 15000;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.cache = new Map();
    this.inFlight = new Map();
  }

  setAuth({ serverUrl, token, orgId }) {
    if (serverUrl !== undefined) {
      const nextUrl = validateServerUrl(serverUrl);
      if (nextUrl !== this.serverUrl) this.cache.clear();
      this.serverUrl = nextUrl;
    }
    if (token !== undefined) {
      if (token !== this.token) this.cache.clear();
      this.token = token;
    }
    if (orgId !== undefined) {
      if (orgId !== this.orgId) this.cache.clear();
      this.orgId = orgId;
    }
  }

  clearCache() {
    this.cache.clear();
  }

  async request(path, { method = 'GET', body, useCache = method === 'GET' } = {}) {
    const url = `${this.serverUrl}${path}`;
    const cacheKey = `${this.serverUrl}::${this.orgId}::${method}::${path}`;

    if (useCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() - cached.at < this.cacheTtlMs) {
        return cached.data;
      }
      if (this.inFlight.has(cacheKey)) {
        return this.inFlight.get(cacheKey);
      }
    }

    const headers = {
      'X-Nexus-Client-Version': CLIENT_VERSION,
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (this.orgId) headers['x-nexus-org'] = this.orgId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    const exec = (async () => {
      try {
        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        if (res.status === 401) {
          throw new Error('Authentication failed (401): check or refresh your NEXUS Bearer token.');
        }
        if (res.status === 403) {
          throw new Error('Access denied (403): verify RBAC role or x-nexus-org tenant ID.');
        }
        if (!res.ok) {
          throw new Error(`NEXUS server error HTTP ${res.status}`);
        }
        const data = await res.json();
        if (useCache) {
          this.cache.set(cacheKey, { at: Date.now(), data });
        }
        return data;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          throw new Error(`Request timed out after ${this.timeoutMs}ms (${path})`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
        this.inFlight.delete(cacheKey);
      }
    })();

    if (useCache) this.inFlight.set(cacheKey, exec);
    return exec;
  }

  async checkHealth() {
    const data = await this.request('/health', { useCache: false });
    if (data?.apiVersion && String(data.apiVersion).split('.')[0] !== SUPPORTED_API_MAJOR) {
      throw new Error(`Incompatible NEXUS API version "${data.apiVersion}" (extension supports v${SUPPORTED_API_MAJOR}.x).`);
    }
    return data;
  }

  getCoverage({ from = 18, to = 24, pm = 'npm' } = {}) {
    const q = new URLSearchParams({ from: String(from), to: String(to), pm: String(pm) });
    return this.request(`/api/coverage?${q.toString()}`);
  }

  async getPortfolioSummary() {
    if (!this.orgId) throw new Error('Organization ID (x-nexus-org) is required for portfolio summary.');
    return this.request('/api/portfolio/summary');
  }

  askCopilot(dir, question, { fromMajor = 18, toMajor = 24 } = {}) {
    return this.request('/api/copilot', {
      method: 'POST',
      body: { dir, question, fromMajor, toMajor },
      useCache: false,
    });
  }
}
