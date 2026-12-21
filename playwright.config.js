import { defineConfig } from '@playwright/test';

const WEB_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';
const API_URL = process.env.E2E_API_URL || 'http://127.0.0.1:3001';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30000,
  expect: { timeout: 10000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command: 'node server/index.js',
          url: `${API_URL}/api/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 120000,
        },
        {
          command: 'npm run dev:web',
          url: WEB_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 120000,
        },
      ],
});
