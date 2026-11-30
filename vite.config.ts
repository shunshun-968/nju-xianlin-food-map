import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { campusCorePreload } from './scripts/vite-campus-preload.mjs';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_');
  return {
    plugins: [react(), campusCorePreload()],
    base: env.VITE_BASE_PATH || '/nju-xianlin-food-map/',
    server: { proxy: { '/backend': { target: 'http://127.0.0.1:8787', rewrite: (path) => path.replace(/^\/backend/, '') } } },
    build: { rollupOptions: { output: { manualChunks: { three: ['three'] } } } },
  };
});
