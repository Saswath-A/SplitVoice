import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [react(), VitePWA({
    registerType: 'prompt',
    manifest: {
      name: 'SplitVoice', short_name: 'SplitVoice', lang: 'en',
      display: 'standalone', start_url: '/', scope: '/',
      theme_color: '#F3EEE3', background_color: '#F3EEE3',
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
    },
    workbox: { globPatterns: ['**/*.{js,css,html,ttf,svg}'], maximumFileSizeToCacheInBytes: 5000000 },
  })],
  server: { port: 5173, strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${process.env.PROXY_PORT??8787}`, changeOrigin: true, ws: true } }, headers: { 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', 'Permissions-Policy':'microphone=(self)' } },
  preview: { allowedHosts: true, proxy: { '/api': { target: `http://127.0.0.1:${process.env.PROXY_PORT??8787}`, changeOrigin: true, ws: true } } },
});
