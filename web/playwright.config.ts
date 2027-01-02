import { defineConfig } from '@playwright/test'

// End-to-end tests: the built app (the container in CI) in a phone-sized
// browser. They expect an empty database and the login password in
// E2E_PASSWORD. Run with: npm run e2e
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  // One long flow (about 90 s now), so far more than the default 30 s.
  timeout: 180_000,
  // One file at a time: they share the server's database, and catalog.e2e.ts,
  // the first by name, expects it empty.
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    viewport: { width: 390, height: 844 },
    trace: 'retain-on-failure',
  },
})
