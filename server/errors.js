import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_LOCAL_URL, detect, hasModel, listModels, localBase, startOllama } from './local.js';

// Turns an AI provider error into something the user can act on.
// `key` is a translation key the interface shows (err.*); `transient` errors
// are worth retrying later; `detail` is the raw message for the activity log.
export class ProviderError extends Error {
  constructor(key, { transient = false, detail = '', status } = {}) {
    super(key);
    this.key = key;
    this.transient = transient;
    this.detail = detail;
    this.status = status;
  }
}

function fromStatus(status, message) {
  const detail = String(message || '').slice(0, 500);
  if (status === 401) return new ProviderError('err.apiKey', { detail, status });
  if (status === 402 || /credit balance|insufficient_quota|billing|payment/i.test(detail)) return new ProviderError('err.credit', { detail, status });
  if (status === 403) return new ProviderError('err.permission', { detail, status });
  if (status === 404) return new ProviderError('err.model', { detail, status });
  if (status === 408 || status === 409 || status === 429) return new ProviderError('err.rateLimit', { transient: true, detail, status });
  if (status === 413) return new ProviderError('err.tooLarge', { detail, status });
  if (status >= 500) return new ProviderError('err.overloaded', { transient: true, detail, status });
  return new ProviderError('err.request', { detail, status });
}

// Errors sent inside a stream carry their type but no HTTP status.
const STREAM_ERRORS = { overloaded_error: 529, rate_limit_error: 429, api_error: 500, authentication_error: 401, permission_error: 403, not_found_error: 404, request_too_large: 413, invalid_request_error: 400 };

export function explainError(err) {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.APIConnectionError) return new ProviderError('err.network', { transient: true, detail: err.message });
  if (err instanceof Anthropic.APIError && err.status) return fromStatus(err.status, err.error?.error?.message || err.message);
  if (err instanceof Anthropic.APIError || err instanceof Anthropic.AnthropicError) {
    const type = err.error?.error?.type || err.error?.type || (/overloaded/i.test(err.message) ? 'overloaded_error' : '');
    if (STREAM_ERRORS[type]) return fromStatus(STREAM_ERRORS[type], err.error?.error?.message || err.message);
    // the connection dropped in the middle of a reply
    if (/terminated|socket|ECONNRESET|stream ended|premature/i.test(err.message)) return new ProviderError('err.network', { transient: true, detail: err.message });
  }
  // fetch() failing to connect (OpenAI-compatible providers)
  if (err instanceof TypeError && /fetch failed|ECONN|ENOTFOUND|ETIMEDOUT/i.test(`${err.message} ${err.cause?.code || ''}`)) {
    return new ProviderError('err.network', { transient: true, detail: err.cause?.code || err.message });
  }
  return new ProviderError(err?.message || String(err), { detail: err?.message || '' });
}

export function httpError(status, body) {
  let message = body;
  try {
    message = JSON.parse(body)?.error?.message || body;
  } catch {
    // not JSON
  }
  return fromStatus(status, message);
}

// Checks a key/model with a request that costs nothing (listing models).
export async function testConnection({ provider, apiKey, baseUrl, model }) {
  try {
    // AI on this PC: is it running, and is the model installed?
    if (provider === 'local') {
      const base = localBase(baseUrl || DEFAULT_LOCAL_URL);
      let found = await detect(base, { apiKey });
      if (!found && (await startOllama(base))) found = await detect(base, { apiKey });
      if (!found) return { ok: false, error: 'err.localDown' };
      if (found.needsKey) return { ok: false, error: 'err.localKey' };
      if (!model) return { ok: false, error: 'err.noModel' };
      const models = await listModels(base, found.kind, { apiKey });
      if (!hasModel(models, model)) return { ok: false, error: 'err.localModel', detail: models.length ? `Installed: ${models.map((m) => m.id).join(', ')}` : 'No models installed yet' };
      return { ok: true, model, name: `${model} (${found.kind === 'ollama' ? 'Ollama' : 'local AI'})` };
    }
    if (provider === 'anthropic') {
      const client = new Anthropic({ apiKey, ...(baseUrl ? { baseURL: baseUrl } : {}), maxRetries: 1, timeout: 20_000 });
      const info = await client.models.retrieve(model);
      return { ok: true, model: info.id, name: info.display_name || info.id };
    }
    const base = String(baseUrl || '').replace(/\/+$/, '');
    if (!base) return { ok: false, error: 'err.noBaseUrl' };
    const res = await fetch(`${base}/models`, { headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw httpError(res.status, await res.text());
    const ids = ((await res.json()).data || []).map((m) => m.id);
    if (model && ids.length && !ids.includes(model)) return { ok: false, error: 'err.model', detail: `Available: ${ids.slice(0, 15).join(', ')}` };
    return { ok: true, model, name: model };
  } catch (err) {
    const e = explainError(err);
    return { ok: false, error: e.key, detail: e.detail };
  }
}
