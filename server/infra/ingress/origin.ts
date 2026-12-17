import type { FastifyInstance } from 'fastify';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isLocal(authority: string | undefined): boolean {
  if (!authority) return false;
  try {
    return LOCAL_HOSTS.has(new URL(authority.includes('://') ? authority : `http://${authority}`).hostname);
  } catch {
    return false;
  }
}

/**
 * Album has no login: it listens on this computer only. What is left to refuse are other websites open in the
 * user's browser, which could otherwise call the API. A foreign `Origin` or a cross-site request is refused, and so
 * is a foreign `Host`, which is how a website reaches a local server by pointing its own domain at 127.0.0.1.
 */
export function registerOriginCheck(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers;
    const api = req.url.startsWith('/api/');
    if (isLocal(host) && (origin === undefined || isLocal(origin)) && !(api && req.headers['sec-fetch-site'] === 'cross-site')) return;
    req.log.warn({ method: req.method, route: req.routeOptions.url, host, origin }, 'refused a request from another site');
    return reply.code(403).send({ error: { code: 'foreign_origin', message: 'Album only answers requests from this computer' } });
  });
}
