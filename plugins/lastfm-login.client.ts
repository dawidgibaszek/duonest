import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { LAST_FM_CALLBACK_PATH, parseLastFmAppReturn, pendingLastFmLogin } from '~/utils/lastFmLogin'

export default defineNuxtPlugin(() => {
  if (!Capacitor.isNativePlatform()) return
  const router = useRouter()

  async function openCallback(url: string) {
    const result = parseLastFmAppReturn(url)
    if (!result || !pendingLastFmLogin(result.state)) return
    await router.isReady()
    await router.replace({ path: LAST_FM_CALLBACK_PATH, query: result })
  }

  void App.addListener('appUrlOpen', ({ url }) => { void openCallback(url).catch(() => {}) }).catch(() => {})
  void App.getLaunchUrl().then(result => {
    if (result?.url) return openCallback(result.url)
  }).catch(() => {})
})
