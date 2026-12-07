import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Publicado em https://<usuario>.github.io/atarefando/
export default defineConfig({
  base: '/atarefando/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Atarefando',
        short_name: 'Atarefando',
        description: 'Lançamento de tarefas da mão de obra de instalações — Surya Instal',
        lang: 'pt-BR',
        theme_color: '#1b3a6b',
        background_color: '#f4f6fa',
        display: 'standalone',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
})
