import { Capacitor } from '@capacitor/core'
import { FirebaseAppCheck } from '@capacitor-firebase/app-check'
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check'
import { useFirebase } from '~/composables/useFirebase'
import { installDuoApiFetch, resolveWebAppCheckSiteKey } from '~/utils/duoApiClient'

let nativeAppCheckReady: Promise<void> | undefined

export default defineNuxtPlugin(() => {
  const { app, auth, db, rtdb, storage } = useFirebase()
  const siteKey = resolveWebAppCheckSiteKey(app.options.appId, window.location.hostname, useRuntimeConfig().public.appCheckRecaptchaSiteKey)
  const provider = Capacitor.isNativePlatform()
    ? new CustomProvider({
        async getToken() {
          nativeAppCheckReady ??= FirebaseAppCheck.initialize().catch(error => {
            nativeAppCheckReady = undefined
            throw error
          })
          await nativeAppCheckReady
          const { token, expireTimeMillis } = await FirebaseAppCheck.getToken()
          if (!expireTimeMillis) throw new Error('Brak daty ważności tokenu Firebase App Check')
          return { token, expireTimeMillis }
        }
      })
    : siteKey ? new ReCaptchaEnterpriseProvider(siteKey) : undefined

  const useEmulators = import.meta.dev && useAppConfig().firebaseUseEmulators
  const appCheck = provider && !useEmulators ? initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true }) : undefined
  installDuoApiFetch(appCheck)

  return {
    provide: {
      firebaseApp: app,
      firebaseAuth: auth,
      firestore: db,
      firebaseRtdb: rtdb,
      firebaseStorage: storage
    }
  }
})
