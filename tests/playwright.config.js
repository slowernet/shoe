import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
    testDir: '.',
    testMatch: '*.spec.js',
    timeout: 60000,
    // Assertions poll the real remote shoe-test database, so allow for its latency
    expect: { timeout: 10000 },
    workers: 8,
    use: { baseURL: 'http://localhost:8888' },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: {
        command: 'firebase emulators:start --only hosting',
        url: 'http://localhost:8888',
        reuseExistingServer: true,
        cwd: '..',
        timeout: 120000
    }
})
