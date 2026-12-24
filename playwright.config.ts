import process from 'node:process';
import { defineConfig } from '@playwright/test';
export default defineConfig({
    testDir: './tests/browser',
    timeout: 45000,
    expect: { timeout: 8000 },
    outputDir: 'target/playwright',
    use: {
        actionTimeout: 8000,
        baseURL: 'http://127.0.0.1:18080',
        channel: process.env.AGENTBENCH_CHROME ? 'chrome' : undefined,
        viewport: { width: 1440, height: 900 },
        trace: 'off',
        screenshot: 'off',
        video: 'off',
    },
});
