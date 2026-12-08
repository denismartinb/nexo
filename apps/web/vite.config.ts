import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  resolve: { alias: {
    '@nexo/contracts/v2': fileURLToPath(new URL('../../packages/contracts/src/v2.ts', import.meta.url)),
    '@nexo/contracts/v21': fileURLToPath(new URL('../../packages/contracts/src/v21.ts', import.meta.url)),
    '@nexo/contracts/router': fileURLToPath(new URL('../../packages/contracts/src/router.ts', import.meta.url)),
    '@nexo/contracts': fileURLToPath(new URL('../../packages/contracts/src/events.ts', import.meta.url)),
  } },
  plugins: [react(), VitePWA({
    disable: process.env.NEXO_STORYBOOK === '1', registerType: 'prompt', injectRegister: 'auto', manifest: false, filename: 'nexo-sw.js',
    workbox: { globPatterns: ['**/*.{html,js,css,woff2,svg,png}'], navigateFallback: '/index.html',
      navigateFallbackDenylist: [/^\/v1(?:\/|$)/, /^\/auth(?:\/|$)/], importScripts: ['/nexo-push.js'],
      runtimeCaching: [], cleanupOutdatedCaches: true },
  })],
  server: { proxy: { '/v1': 'http://localhost:8080', '/auth': 'http://localhost:8080' } },
})
