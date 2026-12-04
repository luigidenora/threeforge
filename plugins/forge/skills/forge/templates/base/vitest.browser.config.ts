import { existsSync } from 'node:fs';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// CHROMIUM_PATH, else a system Chromium or Chrome (the ones `forge doctor` finds), else Playwright's own
// (npx playwright install chromium).
const SYSTEM_BROWSERS = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const chromium = process.env['CHROMIUM_PATH'] ?? SYSTEM_BROWSERS.find((path) => existsSync(path));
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
