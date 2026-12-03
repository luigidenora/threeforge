import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  // three.js alone is about 1 MB minified: warn only above that.
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1600 },
  // Model sources (models/ at the root) and forge's own state are not app code: never reload for them. Only the root
  // models/ folder: public/models must stay watched, or Vite would not serve a model baked after the server started.
  // Forward slashes: the watcher reads ignore patterns as globs, where a Windows backslash is an escape.
  server: { watch: { ignored: ['**/.forge/**', `${fileURLToPath(new URL('./models/', import.meta.url)).replaceAll('\\', '/')}**`] } },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] }
});
