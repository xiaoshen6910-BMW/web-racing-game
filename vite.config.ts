import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // Three.js is a single large vendor dependency; keep the build output clean.
    chunkSizeWarningLimit: 900,
  },
});
