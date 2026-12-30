import { defineConfig } from '@playwright/test';
import {
  E2E_API_PORT,
  E2E_API_URL,
  E2E_WEB_PORT,
  E2E_WEB_URL,
  buildE2eServerEnv,
} from './tests/e2e/e2e-env.js';

const WEB_URL = E2E_WEB_URL;
const API_URL = E2E_API_URL;
const serverEnv = buildE2eServerEnv();

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30000,
  expect: { timeout: 10000 },
  // The suite shares one local E2E database and local API process.
  workers: 1,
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
          command: 'node tests/e2e/start-api.js',
          url: `${API_URL}/api/health`,
          // Never reuse a developer server: it may point at a different database.
          reuseExistingServer: false,
          timeout: 180000,
          env: {
            ...process.env,
            ...serverEnv,
            API_PORT: String(E2E_API_PORT),
          },
        },
        {
          // E2E runs against the production bundle so cold Vite transforms do
          // not dominate test timing under constrained local resources.
          command: `npm run build && npm run preview:web -- --port ${E2E_WEB_PORT} --strictPort`,
          url: WEB_URL,
          reuseExistingServer: false,
          timeout: 180000,
          env: {
            ...process.env,
            VITE_SUPABASE_URL: serverEnv.VITE_SUPABASE_URL,
            VITE_SUPABASE_PUBLISHABLE_KEY: serverEnv.VITE_SUPABASE_PUBLISHABLE_KEY,
            API_PROXY_TARGET: API_URL,
          },
        },
      ],
});
