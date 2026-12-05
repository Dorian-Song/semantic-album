import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.API_PORT ?? '3200';
const apiKey = process.env.ALBUM_API_KEY ?? '';
// start.sh points this at the HTTPS gateway (../gateway) when it runs; otherwise straight at the backend.
const upstream = process.env.API_UPSTREAM || `http://127.0.0.1:${apiPort}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    // The browser only ever talks to the local backend; the proxy adds the API key so the page never holds it.
    // The gateway's certificate comes from Caddy's local CA, which Node does not know, hence secure: false.
    proxy: { '/api': { target: upstream, changeOrigin: true, secure: false, headers: apiKey ? { 'X-API-Key': apiKey } : {} } },
  },
});
