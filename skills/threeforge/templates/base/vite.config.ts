import { defineConfig } from 'vite';

export default defineConfig({
  // three.js alone is about 1 MB minified: warn only above that.
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1600 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] }
});
