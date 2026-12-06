import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The production build is emitted to ../public and served by Express,
// so the whole application ships as a single container and a single port.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../public', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8080' } },
});
