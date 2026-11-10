import { DEFAULT_LOCAL_URL, detect, hasModel, isMemoryError, listModels, localBase, startOllama } from './local.js';

// Turns an error from the local AI into something the user can act on.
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
  // the model doesn't fit in this PC's memory: waiting won't help, a smaller model will
  if (isMemoryError(detail)) return new ProviderError('err.localMemory', { detail, status });
  if (status === 401 || status === 403) return new ProviderError('err.localKey', { detail, status });
  if (status === 404) return new ProviderError('err.localModel', { detail, status });
  if (status === 408 || status === 409 || status === 429) return new ProviderError('err.rateLimit', { transient: true, detail, status });
  if (status === 413 || /context (length|window)|too (long|large)|exceeds? (the )?(maximum|available) context/i.test(detail)) return new ProviderError('err.tooLarge', { detail, status });
  // the model's process stopped (out of memory, a driver problem…): Ollama starts it again
  if (status >= 500) return new ProviderError('err.overloaded', { transient: true, detail, status });
  return new ProviderError('err.request', { detail, status });
}

export function explainError(err) {
  if (err instanceof ProviderError) return err;
  // fetch() failing to connect
  if (err instanceof TypeError && /fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|terminated|socket/i.test(`${err.message} ${err.cause?.code || ''}`)) {
    return new ProviderError('err.localDown', { transient: true, detail: err.cause?.code || err.message });
  }
  return new ProviderError(err?.message || String(err), { detail: err?.message || '' });
}

export function httpError(status, body) {
  let message = body;
  try {
    const data = JSON.parse(body);
    message = data?.error?.message || data?.error || body;
  } catch {
    // not JSON
  }
  return fromStatus(status, typeof message === 'string' ? message : body);
}

// Checks the local AI at an address without running anything: is it there
// (started when it's Ollama on this PC), and is the model downloaded?
export async function testConnection({ apiKey = '', baseUrl, model }) {
  try {
    const base = localBase(baseUrl || DEFAULT_LOCAL_URL);
    let found = await detect(base, { apiKey });
    if (!found && (await startOllama(base, { force: true }))) found = await detect(base, { apiKey });
    if (!found) return { ok: false, error: 'err.localDown' };
    if (found.needsKey) return { ok: false, error: 'err.localKey' };
    if (!model) return { ok: false, error: 'err.noModel' };
    const models = await listModels(base, found.kind, { apiKey });
    if (!hasModel(models, model)) return { ok: false, error: 'err.localModel', detail: models.length ? `Installed: ${models.map((m) => m.id).join(', ')}` : 'No models installed yet' };
    return { ok: true, model, name: `${model} (${found.kind === 'ollama' ? 'Ollama' : 'local AI'})` };
  } catch (err) {
    const e = explainError(err);
    return { ok: false, error: e.key, detail: e.detail };
  }
}
