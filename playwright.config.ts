import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'web',
  testMatch: '**/*.pw.ts',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  timeout: 50000,
  expect: { timeout: 9000 },
})
