import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const target = process.env.VITE_API_TARGET || env.VITE_API_TARGET || 'http://localhost:8000';
  // /live/* is the backend's phone page. Vite still serves its own module import of live/art.js (?raw) used by the big screen.
  const proxy = { '/api': { target, changeOrigin: true }, '^/live/(?!art\\.js\\?)': { target, changeOrigin: true } };
  return {
    plugins: [react()],
    server: { host: true, port: 5173, proxy },
    preview: { host: true, port: 4173, proxy },
  };
});
