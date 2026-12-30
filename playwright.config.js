const { defineConfig } = require('@playwright/test')

const port = 2100

module.exports = defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // Several browsers at once can be slow, above all without a graphics card.
  timeout: 90_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    // Nobody is here for the first time, except where a test says so.
    storageState: { cookies: [], origins: [{ origin: `http://localhost:${port}`, localStorage: [{ name: 'hushwords.introduced', value: 'true' }] }] },
  },
  webServer: {
    command: 'node app.js',
    url: `http://localhost:${port}/status`,
    // Otherwise with the settings in the repository, which are what people play with.
    env: { PORT: String(port), ADMIN_PASSWORD: 'only for the tests' },
  },
})
