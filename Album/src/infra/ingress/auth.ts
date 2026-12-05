import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

/** owner: everything. viewer: browse and search, nothing that changes the library or reads the host's folders. */
export type Role = 'owner' | 'viewer';
export interface ApiKeys {
  owner: string | null;
  viewer: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    role?: Role;
  }
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Searches are POSTs (the query is a body) but change nothing. */
const VIEWER_POSTS = new Set(['/api/search', '/api/search/image']);
/** Reads that reveal configuration or the host's file system. */
const OWNER_READS = ['/api/settings', '/api/imports/folders', '/api/baserow'];

/** `route` is the matched route pattern (e.g. /api/photos/:id), so encoded or odd spellings of a URL cannot slip past. */
export function viewerMay(method: string, route: string): boolean {
  if (method === 'GET' || method === 'HEAD') return !OWNER_READS.some((p) => route === p || route.startsWith(`${p}/`));
  return method === 'POST' && VIEWER_POSTS.has(route);
}

/**
 * Every /api request except the health check must carry `X-API-Key`; the key decides the role. The web app never
 * sees a key: the dev proxy adds the owner key. A null owner key turns the check off.
 */
export function registerApiKey(app: FastifyInstance, keys: ApiKeys): void {
  if (!keys.owner) {
    app.log.warn('ALBUM_API_KEY is not set; the API accepts requests without a key');
    return;
  }
  const owner = digest(keys.owner);
  const viewer = keys.viewer ? digest(keys.viewer) : null;
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || req.url === '/api/health') return;
    const given = req.headers['x-api-key'];
    const d = typeof given === 'string' ? digest(given) : null;
    if (d && timingSafeEqual(d, owner)) req.role = 'owner';
    else if (d && viewer && timingSafeEqual(d, viewer)) req.role = 'viewer';
    else {
      req.log.warn({ method: req.method, url: req.url, ip: req.ip }, 'rejected request without a valid API key');
      return reply.code(401).send({ error: { code: 'unauthorized', message: 'Missing or invalid X-API-Key' } });
    }
    const route = req.routeOptions.url ?? req.url.split('?')[0]!;
    if (req.role === 'viewer' && !viewerMay(req.method, route)) {
      req.log.warn({ method: req.method, route, ip: req.ip }, 'viewer key refused');
      return reply.code(403).send({ error: { code: 'forbidden', message: 'This key may only browse and search' } });
    }
  });
}

/**
 * Audit trail: one log line per request that may change something, with who (role), what (method and route) and
 * the outcome. Metadata only, never bodies. Reads are not logged, because the web app polls progress.
 */
export function registerAuditLog(app: FastifyInstance): void {
  app.addHook('onResponse', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    req.log.info(
      { audit: true, role: req.role ?? 'none', method: req.method, route: req.routeOptions.url ?? req.url, status: reply.statusCode, ms: Math.round(reply.elapsedTime) },
      'audit',
    );
  });
}
