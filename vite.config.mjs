import path from 'path'
import { fileURLToPath } from 'url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vuetifyMod from '@vuetify/vite-plugin'
const vuetify = vuetifyMod.default ?? vuetifyMod
import { VitePWA } from 'vite-plugin-pwa'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const config = ({
  base: '/baro-save-editor-HH-test/',
  plugins: [
    vue(),
    vuetify(),
    VitePWA({
      manifest: {
        name: 'Barotrauma Save Editor (HH)',
        short_name: 'baro-save-editor',
        description: 'Save and submarine editing tools for Barotrauma',
        theme_color: '#4CAF50',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      registerType: 'prompt',
      workbox: { sourcemap: true },
    }),
  ],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, 'src') },
      { find: 'stream', replacement: 'stream-browserify' },
    ],
  },
  server: { fs: { strict: false } },
})

export default config
