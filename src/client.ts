import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  createApiClient,
  deferredEnv,
  loadDotenvSafely,
  type ApiClient,
} from '@chrischall/mcp-utils';

// Load .env for local dev; silently skip if dotenv is unavailable (e.g. mcpb bundle).
const __dirname = dirname(fileURLToPath(import.meta.url));
await loadDotenvSafely({ path: join(__dirname, '..', '.env'), override: false });

const BASE_URL = 'https://api.tempo.io';

export class TempoClient {
  private readonly api: ApiClient;

  /**
   * The token is read once, now, but its absence is reported at the first
   * tool call rather than at boot, so the server still starts (and answers the
   * host's install-time smoke test) when TEMPO_API_TOKEN isn't set yet.
   */
  constructor() {
    const token = deferredEnv('TEMPO_API_TOKEN', {
      message: 'TEMPO_API_TOKEN environment variable is required',
      hint: 'Set TEMPO_API_TOKEN to an API token from Tempo → Settings → API integration.',
    });
    // onUnauthorized/onRateLimited preserve Tempo's documented auth/rate-limit
    // messages (see CLAUDE.md Gotchas) without wrapping every request in a
    // try/catch; timeout bounds each attempt so a hung upstream can't stall
    // the tool call until the host kills it.
    this.api = createApiClient({
      baseUrl: BASE_URL,
      getToken: token.get,
      serviceName: 'Tempo',
      retry: { count: 1, delayMs: 2000 },
      timeout: 30_000,
      onUnauthorized: () => new Error('TEMPO_API_TOKEN is invalid or expired'),
      onRateLimited: () => new Error('Rate limited by Tempo API'),
    });
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    queryParams?: Record<string, unknown>
  ): Promise<T> {
    return this.api.fetchJson<T>(method, path, {
      ...(body !== undefined ? { body } : {}),
      ...(queryParams !== undefined ? { query: queryParams } : {}),
    });
  }
}
