// https://nuxt.com/docs/api/configuration/nuxt-config
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import nuxtAdminProxy from './scripts/nuxtAdminProxy'
import { DUONEST_EMULATOR_PROJECT_ID } from './utils/firebaseEmulatorProject'

const androidProperties = 'android/local.properties'
const androidMapsConfigured = Boolean(process.env.MAPS_API_KEY?.trim()) ||
  (existsSync(androidProperties) && /^MAPS_API_KEY\s*=\s*\S+/m.test(readFileSync(androidProperties, 'utf8')))
const productionMinigameServerUrl = 'https://duonest-minigames-273218538953.europe-west1.run.app'
const localMinigameServerUrl = process.env.FIREBASE_USE_EMULATORS === '1' &&
  existsSync('minigames/node_modules/@colyseus/core/package.json') ? 'http://127.0.0.1:2567' : ''

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  ssr: false, // Ionic and Capacitor use the same generated SPA bundle.
  // Cream boot screen shown before the JS bundle loads (mirrored by pages/index.vue)
  spaLoadingTemplate: 'spa-loading-template.html',
  devtools: { enabled: false },

  experimental: {
    appManifest: false
  },

  modules: [
    '@nuxtjs/ionic',
    function configureFirebaseEmulators(_options, nuxt) {
      if (nuxt.options._prepare || !nuxt.options.dev || process.env.FIREBASE_USE_EMULATORS !== '1') return
      if (process.env.DUONEST_DEV_FIREBASE_READY !== '1' || process.env.GCLOUD_PROJECT !== DUONEST_EMULATOR_PROJECT_ID) {
        throw new Error('Tryb emulatorów uruchom przez npm run dev, aby przygotować konta testowe.')
      }
      nuxt.options.appConfig.firebaseUseEmulators = true
      nuxt.options.nitro.devHandlers = []
      nuxt.options.nitro.devProxy = {
        '/api': { target: `http://127.0.0.1:5001/${DUONEST_EMULATOR_PROJECT_ID}/europe-west1/api/api`, changeOrigin: true }
      }
    }
  ],

  vite: {
    optimizeDeps: {
      include: [
        'canvas-confetti',
        'ionicons/icons',
        'qrcode',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/database',
        'firebase/storage'
      ]
    },
    server: {
      watch: {
        usePolling: false
      }
    }
  },

  nitro: {
    devHandlers: [{ handler: nuxtAdminProxy }],
    devProxy: {
      '/api': {
        target: 'https://duonestapp.pl/api',
        changeOrigin: true
      }
    },
    prerender: {
      crawlLinks: false,
      routes: ['/']
    },
    routeRules: {
      '/**': {
        headers: {
          'X-Frame-Options': 'DENY',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          // camera=(self): the pairing QR scanner needs the camera on our own origin
          'Permissions-Policy': process.env.NODE_ENV === 'development' ? 'camera=(self), microphone=(), geolocation=(self)' : 'camera=(self), microphone=(), geolocation=()'
        }
      }
    }
  },
  hooks: {
    'nitro:config'(config) {
      if (config.static) config.output = { ...config.output, publicDir: fileURLToPath(new URL('./dist', import.meta.url)) }
    }
  },

  ionic: {
    css: {
      utilities: true
    },
    config: {
      // Automatic native platform adaptation: Ionic defaults to 'ios' on iOS and 'md' on Android
      swipeBackEnabled: true,
      animated: true,
      rippleEffect: true
    }
  },

  appConfig: { firebaseUseEmulators: false },
  runtimeConfig: {
    public: {
      minigameServerUrl: process.env.NUXT_PUBLIC_MINIGAME_SERVER_URL ||
        (process.env.NODE_ENV === 'development' ? localMinigameServerUrl : productionMinigameServerUrl),
      googleMapsAndroidConfigured: androidMapsConfigured,
      appCheckRecaptchaSiteKey: process.env.NUXT_PUBLIC_APP_CHECK_RECAPTCHA_SITE_KEY || '',
      vapidPublicKey: process.env.VAPID_PUBLIC_KEY || process.env.NUXT_PUBLIC_VAPID_PUBLIC_KEY || ''
    }
  },

  app: {
    head: {
      title: 'DuoNest - Wspólny Dom & Relacja',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover' },
        { name: 'description', content: 'Minimalistyczna aplikacja dla par - wspólne zakupy, domowe obowiązki, kalendarz i budowanie relacji.' },
        // Updated per route by plugins/status-bar.client.ts.
        { name: 'theme-color', content: '#fce1ee' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        { name: 'apple-mobile-web-app-title', content: 'DuoNest' },
        { name: 'apple-touch-fullscreen', content: 'yes' },
        { name: 'format-detection', content: 'telephone=no' },

        // Open Graph
        { property: 'og:site_name', content: 'DuoNest' },
        { property: 'og:type', content: 'website' },
        { property: 'og:url', content: 'https://duonestapp.pl' },
        { property: 'og:title', content: 'DuoNest - Wspólny Dom & Relacja' },
        { property: 'og:description', content: 'Minimalistyczna aplikacja dla par - wspólne zakupy, domowe obowiązki, kalendarz i budowanie relacji.' },
        { property: 'og:image', content: 'https://duonestapp.pl/icon.png' },
        { property: 'og:locale', content: 'pl_PL' },

        // Twitter Card
        { name: 'twitter:card', content: 'summary_large_image' },
        { name: 'twitter:title', content: 'DuoNest - Wspólny Dom & Relacja' },
        { name: 'twitter:description', content: 'Minimalistyczna aplikacja dla par - wspólne zakupy, domowe obowiązki, kalendarz i budowanie relacji.' },
        { name: 'twitter:image', content: 'https://duonestapp.pl/icon.png' }
      ],
      link: [
        { rel: 'canonical', href: 'https://duonestapp.pl' },
        { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg?v=3' },
        { rel: 'icon', type: 'image/png', sizes: '512x512', href: '/favicon.png?v=3' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png?v=3' },
        { rel: 'preload', href: '/fonts/nunito-latin.woff2', as: 'font', type: 'font/woff2', crossorigin: '' }
      ]
    }
  },

  css: [
    '~/assets/css/main.css',
    '~/assets/css/auth.css'
  ]
})
