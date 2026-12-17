import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/**
 * Serves the built web app next to the API, so one address is enough. Any other path gets index.html, because the
 * pages are routed in the browser; an unknown /api path stays a JSON 404.
 */
export async function registerWebApp(app: FastifyInstance, webDir: string): Promise<void> {
  const built = fs.existsSync(path.join(webDir, 'index.html'));
  if (built) {
    await app.register(fastifyStatic, {
      root: webDir,
      cacheControl: false,
      // Vite puts a content hash in every asset name; index.html must be checked again each time.
      setHeaders: (reply, file) => void reply.header('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || !built || req.method !== 'GET') {
      return reply.code(404).send({ error: { code: 'not_found', message: built ? 'No such address' : 'The web app has not been built yet (pnpm build)' } });
    }
    return reply.sendFile('index.html');
  });
}
