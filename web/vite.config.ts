import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Development only: the built app is served by the backend itself (server/infra/ingress/web.ts).
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT || '3200'}` },
  },
});
