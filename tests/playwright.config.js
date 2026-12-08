import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
    testDir: '.',
    testMatch: '*.spec.js',
    timeout: 60000,
    workers: 1,
    use: { baseURL: 'http://localhost:8888' },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: {
        command: 'firebase emulators:start --only hosting --project shoe-slowernet',
        url: 'http://localhost:8888',
        reuseExistingServer: true,
        cwd: '..',
        timeout: 120000
    }
})
