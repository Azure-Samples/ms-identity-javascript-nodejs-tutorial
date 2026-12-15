const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
    testDir: '.',
    webServer: {
        command: 'npm start',
        url: 'http://127.0.0.1:4000',
        reuseExistingServer: !process.env.CI,
    },
    use: {
        baseURL: 'http://127.0.0.1:4000',
        trace: 'retain-on-failure',
    },
});
