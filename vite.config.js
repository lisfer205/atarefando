import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'node:fs'

// Versão = número do package.json + data e hora da publicação (horário de Brasília)
const pacote = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const quando = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16)
const VERSAO = `${pacote.version} · ${quando}`

// versao.json: o botão "Buscar atualização" compara com a versão que está aberta
const arquivoVersao = {
  name: 'versao-json',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'versao.json', source: JSON.stringify({ versao: VERSAO }) })
  },
}

// Publicado em https://<usuario>.github.io/atarefando/
export default defineConfig({
  base: '/atarefando/',
  define: { __VERSAO__: JSON.stringify(VERSAO) },
  plugins: [
    react(),
    arquivoVersao,
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: { globPatterns: ['**/*.{js,css,html,svg,woff2}'] },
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
