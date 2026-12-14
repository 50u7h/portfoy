import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ['chart.js']
        }
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'assets/favicon.svg',
        'assets/apple-touch-icon.png',
        'assets/icon-192.png',
        'assets/icon-512.png'
      ],
      manifest: {
        id: './',
        name: 'Portföy Yönetimi',
        short_name: 'Portföy',
        description: 'Google Sheets tabanlı kişisel portföy takip uygulaması',
        lang: 'tr',
        start_url: './index.html',
        scope: './',
        display: 'standalone',
        orientation: 'portrait-primary',
        background_color: '#0b1120',
        theme_color: '#0b1120',
        categories: ['finance', 'productivity'],
        icons: [
          {
            src: './assets/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './assets/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: './assets/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: './index.html',
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/script\.google(usercontent)?\.com\/.*/i,
            handler: 'NetworkOnly'
          }
        ]
      }
    })
  ]
});
