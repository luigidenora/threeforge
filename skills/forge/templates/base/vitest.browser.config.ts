import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// CHROMIUM_PATH points at a system Chromium; without it Playwright uses its own (npx playwright install chromium).
const chromium = process.env['CHROMIUM_PATH'];
const launchOptions = {
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan'],
  ...(chromium === undefined ? {} : { executablePath: chromium })
};

export default defineConfig({
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  test: {
    name: 'browser',
    include: ['tests/browser/**/*.test.ts'],
    testTimeout: 60000,
    // Parallel files create GPU devices concurrently; on some GPUs the adapter request then fails.
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({ launchOptions }),
      instances: [{ browser: 'chromium' }]
    }
  }
});
