import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4321',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'pnpm build:staging && pnpm preview --host 127.0.0.1 --port 4321',
    url: 'http://127.0.0.1:4321/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 90_000,
  },
});
