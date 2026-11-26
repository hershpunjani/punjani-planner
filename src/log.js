// Structured logs (searchable in the Cloudflare dashboard), as Cloudflare's best practices recommend.
export function logError(message, err, extra = {}) {
  console.error(JSON.stringify({
    level: 'error', message, ...extra,
    error: err instanceof Error ? err.message : String(err ?? '')
  }));
}

export function logInfo(message, extra = {}) {
  console.log(JSON.stringify({ level: 'info', message, ...extra }));
}
