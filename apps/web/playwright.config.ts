import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure', screenshot: 'only-on-failure', viewport: { width: 1440, height: 900 } },
  // PW_CHANNEL=chrome runs against an installed Google Chrome instead of the bundled Chromium.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, channel: process.env.PW_CHANNEL || undefined } }],
  webServer: {
    command: 'node ../../infrastructure/scripts/e2e-stack.mjs',
    url: 'http://localhost:3100/login',
    timeout: 360_000,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
  },
});
