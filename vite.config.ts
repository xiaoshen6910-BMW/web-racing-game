import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: true,
  },
  build: {
    // Three.js + the procedural game shell stay in one carefully budgeted
    // chunk; PeerJS is split into its own lazy-loaded chunk.
    chunkSizeWarningLimit: 1000,
  },
});
