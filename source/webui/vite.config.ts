import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/static/spa/',
  plugins: [react()],
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:8848', '/socket.io': { target: 'http://127.0.0.1:8848', ws: true }, '/static/vendor': 'http://127.0.0.1:8848' },
  },
  build: {
    outDir: '../static/spa',
    emptyOutDir: true,
    target: 'es2022',
    manifest: true,
    sourcemap: false,
  },
});
