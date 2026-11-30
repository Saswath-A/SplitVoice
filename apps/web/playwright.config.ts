import { defineConfig } from '@playwright/test';
const port = Number(process.env.PW_PORT ?? 5173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PW_PORT');

export default defineConfig({
  testDir: '../../tests/e2e',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  timeout: 300000,
  expect: { timeout: 15000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: process.env.PW_BROWSER === 'firefox' ? 'firefox' : 'chromium',
    ...(process.env.PW_EXECUTABLE_PATH ? { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } } : {}),
    trace: 'retain-on-failure',
  },
  projects: [
    { name: '390x844', use: { viewport: { width: 390, height: 844 } } },
    { name: '360x800', use: { viewport: { width: 360, height: 800 } } },
  ],
  webServer: {
    command: process.env.PW_SKIP_BUILD === '1' ? `pnpm preview --port ${port}` : `pnpm build && pnpm preview --port ${port}`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: process.env.PW_SKIP_BUILD === '1' && process.env.PW_REUSE_SERVER !== '0',
    timeout: 120000,
  },
});
