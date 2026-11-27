import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '../../tests/e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: 'http://127.0.0.1:5173',
    browserName: process.env.PW_BROWSER === 'firefox' ? 'firefox' : 'chromium',
    ...(process.env.PW_EXECUTABLE_PATH ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } } : {}),
    trace: 'retain-on-failure',
  },
  projects: [
    { name: '390x844', use: { viewport: { width: 390, height: 844 } } },
    { name: '360x800', use: { viewport: { width: 360, height: 800 } } },
  ],
  webServer: {
    command: process.env.PW_SKIP_BUILD === '1' ? 'pnpm preview --port 5173' : 'pnpm build && pnpm preview --port 5173',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: process.env.PW_SKIP_BUILD === '1',
    timeout: 120000,
  },
});
