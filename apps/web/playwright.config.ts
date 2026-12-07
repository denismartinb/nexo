import { defineConfig, devices } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const f1Origin = process.env.NEXO_F1_API_ORIGIN

export default defineConfig({
  testDir: './e2e', timeout: 45_000, expect: { timeout: 15_000 },
  fullyParallel: true, workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: f1Origin ?? 'http://127.0.0.1:8080', trace: 'retain-on-failure', screenshot: 'only-on-failure',
    // Entornos con un Chromium preinstalado de otra versión: NEXO_CHROMIUM=/ruta/al/chrome.
    ...(process.env.NEXO_CHROMIUM ? { launchOptions: { executablePath: process.env.NEXO_CHROMIUM } } : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: f1Origin ? undefined : {
    command: 'node server.ts', cwd: fileURLToPath(new URL('../../services/api', import.meta.url)),
    env: { NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_LOCAL_OWNER: '1', NEXO_WEB_DIR: '../../apps/web/dist', PORT: '8080' },
    url: 'http://127.0.0.1:8080/v1/health', reuseExistingServer: false,
  },
})
