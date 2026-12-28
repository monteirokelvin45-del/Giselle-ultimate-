import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backend = env.VITE_GISELLE_API_PROXY || 'http://127.0.0.1:8000';

  return {
    // Capacitor serves from the WebView origin root; web production uses Nginx's cockpit prefix.
    base: mode === 'production' ? '/cockpit/' : '/',
    plugins: [react()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      allowedHosts: true,
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/healthz': { target: backend, changeOrigin: true },
        '/readyz': { target: backend, changeOrigin: true },
        '/docs': { target: backend, changeOrigin: true },
        '/openapi.json': { target: backend, changeOrigin: true },
        '/vnc': { target: backend, changeOrigin: true, ws: true },
      },
    },
    preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
  };
});
