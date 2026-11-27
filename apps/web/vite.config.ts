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
  server: { port: 5173, strictPort: true },
});
