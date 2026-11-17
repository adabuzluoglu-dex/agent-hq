// Is this error the internet not answering (no connection, no name lookup,
// a timeout), as opposed to a site answering with an error?
const NET_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'ECONNABORTED']);

export function isNetworkError(err) {
  const code = err?.cause?.code || err?.code || '';
  return NET_CODES.has(code) || err?.name === 'TimeoutError' || /fetch failed|getaddrinfo|socket hang up|network/i.test(String(err?.message || ''));
}
