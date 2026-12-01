import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../', import.meta.url))
const output = join(repo, 'dist-hosting')

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  experimental: { appManifest: false, prerenderErrorPages: [404] },
  modules: ['@nuxtjs/ionic'],
  ionic: { integrations: { router: false } },
  alias: { '~': repo, '@': repo },
  vite: { vue: { template: { transformAssetUrls: { includeAbsolute: false } } } },
  css: [join(repo, 'assets/css/main.css'), join(repo, 'assets/css/auth.css')],
  components: [{
    path: join(repo, 'components'),
    pattern: 'Duo{Admin*,NestDisclosure,PetCharacter,PetItemArt,PetRarityBadge,Download}.vue'
  }],
  app: {
    head: {
      htmlAttrs: { lang: 'pl' },
      title: 'DuoNest',
      meta: [
        { name: 'description', content: 'DuoNest — aplikacja dla par na iOS i Androida.' },
        { name: 'theme-color', content: '#fce1ee' }
      ],
      link: [{ rel: 'icon', href: '/logo.svg', type: 'image/svg+xml' }]
    }
  },
  nitro: {
    output: { publicDir: output },
    prerender: { crawlLinks: false, routes: ['/', '/admin'] }
  },
  routeRules: { '/admin': { ssr: false } },
  hooks: {
    'pages:extend'(pages) {
      pages.push({ name: 'admin', path: '/admin', file: join(repo, 'pages/admin.vue') })
    }
  }
})
