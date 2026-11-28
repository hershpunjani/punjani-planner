// Serves the phone app's files (packed into the Worker by scripts/build-static.mjs).
import { FILES } from './static-files.js';

const decoded = new Map();
function bodyOf(file) {
  if (file.text !== undefined) return file.text;
  if (!decoded.has(file.etag)) decoded.set(file.etag, Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)));
  return decoded.get(file.etag);
}

// The app page, the service worker and the manifest must always be fresh; the rest can be kept for an hour.
const ALWAYS_FRESH = new Set(['/index.html', '/sw.js']);

export function serveStatic(request) {
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.endsWith('/')) path += 'index.html';
  let file = FILES[path];
  // Unknown pages without a file extension get the app (it handles its own screens).
  if (!file && !/\.[a-z0-9]+$/i.test(path)) { path = '/index.html'; file = FILES[path]; }
  if (!file) return new Response('Not found', { status: 404 });
  const headers = {
    'content-type': file.type,
    etag: file.etag,
    'cache-control': ALWAYS_FRESH.has(path) ? 'no-cache' : 'public, max-age=3600',
    'x-content-type-options': 'nosniff'
  };
  const k = url.searchParams.get('k');
  if (path === '/index.html' && k && /^[A-Za-z0-9_-]{16,80}$/.test(k)) {
    // So "Add to Home Screen" saves an icon that opens as this person, even on iPhones.
    const html = file.text.replace('href="/manifest.webmanifest"', `href="/manifest.webmanifest?k=${k}"`);
    const { etag, ...fresh } = headers;
    return new Response(request.method === 'HEAD' ? null : html, { headers: { ...fresh, 'cache-control': 'no-store' } });
  }
  if (request.headers.get('if-none-match') === file.etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : bodyOf(file), { headers });
}
