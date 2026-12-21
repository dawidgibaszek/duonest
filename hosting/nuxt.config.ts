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
  vite: {
    ssr: { noExternal: ['unctx'] },
    vue: { template: { transformAssetUrls: { includeAbsolute: false } } }
  },
  css: [join(repo, 'assets/css/main.css'), join(repo, 'assets/css/auth.css')],
  runtimeConfig: { public: { appCheckRecaptchaSiteKey: process.env.NUXT_PUBLIC_APP_CHECK_RECAPTCHA_SITE_KEY || '' } },
  components: [{
    path: join(repo, 'components'),
    pattern: 'Duo{Admin*,NestDisclosure,PetCharacter,PetItemArt,PetRarityBadge,LegalLinks}.vue'
  }],
  app: {
    head: {
      htmlAttrs: { lang: 'pl' },
      title: 'DuoNest',
      meta: [
        { name: 'description', content: 'DuoNest - aplikacja dla par na iOS i Androida.' },
        { name: 'theme-color', content: '#fce1ee' },
        { property: 'og:image', content: 'https://duonestapp.pl/icon.png' }
      ],
      link: [
        { rel: 'icon', href: '/logo.svg?v=4', type: 'image/svg+xml' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png?v=4' }
      ]
    }
  },
  nitro: {
    output: { publicDir: output },
    prerender: { crawlLinks: false, ignore: [/^\/$/], routes: ['/admin', '/polityka-prywatnosci', '/regulamin', '/pomoc', '/usun-konto'] }
  },
  routeRules: { '/admin': { ssr: false } },
  hooks: {
    'pages:extend'(pages) {
      pages.push({ name: 'admin', path: '/admin', file: join(repo, 'pages/admin.vue') })
    }
  }
})
