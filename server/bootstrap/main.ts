import { loadEnv } from '../infra/settings/env.js';
import { createApp } from './app.js';

const env = loadEnv();
const { app, start } = await createApp(env, { level: process.env.LOG_LEVEL ?? 'info' });
await start();

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

// This computer only: Album has no login, and folder import can read any folder the user can.
await app.listen({ host: '127.0.0.1', port: env.port });
