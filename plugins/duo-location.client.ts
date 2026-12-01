import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { computed, ref, watch } from 'vue'
import { isAuthLoading, isLoggingOut } from '~/composables/duo/state'
import { observeDuoLocation, stopDuoLocation, useDuoLocation } from '~/composables/useDuoLocation'
import { needsPairingOnboarding } from '~/composables/useDuoPersonalization'

export default defineNuxtPlugin(() => {
  const native = Capacitor.isNativePlatform()
  const foreground = ref(!native && !document.hidden)
  const {
    activePair, deviceKey, clock, resumeSharing, theirPosition, requestPartnerLocation, partnerLocationRequestMessage
  } = useDuoLocation()
  const pairKey = computed(() => {
    const pair = activePair.value
    return !needsPairingOnboarding.value && pair?.pid && pair.own && pair.partner
      ? `${pair.uid}:${pair.pid}:${pair.own}:${pair.partner}` : ''
  })
  watch(pairKey, (key, _, onCleanup) => {
    const stop = observeDuoLocation(key ? activePair.value : null)
    if (stop) onCleanup(stop)
  }, { immediate: true })

  watch(() => foreground.value && !isAuthLoading.value && !isLoggingOut.value && pairKey.value,
    async (key, _, onCleanup) => {
      partnerLocationRequestMessage.value = ''
      if (!key) return
      const freshAfter = Math.max(theirPosition.value?.captured_at ?? 0, Date.now() - 60_000)
      let cancelled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const hasNewFix = () => (theirPosition.value?.captured_at ?? 0) > freshAfter
      const stop = watch(hasNewFix, (updated) => {
        if (!updated) return
        clearTimeout(timer)
        partnerLocationRequestMessage.value = ''
      })
      onCleanup(() => {
        cancelled = true
        clearTimeout(timer)
        stop()
      })
      partnerLocationRequestMessage.value = 'Sprawdzam, czy jest nowszy odczyt…'
      try {
        const { status } = await requestPartnerLocation()
        if (cancelled || hasNewFix()) return
        if (status === 'requested') {
          partnerLocationRequestMessage.value = 'Czekam na odczyt z drugiego telefonu…'
          timer = setTimeout(() => {
            partnerLocationRequestMessage.value = 'Telefon nie przesłał nowego odczytu.'
          }, 45_000)
        } else {
          partnerLocationRequestMessage.value = status === 'recent' ? '' : status === 'cooldown'
            ? 'Prośba o odczyt była już wysłana.'
            : 'Nie udało się poprosić telefonu o nowy odczyt.'
        }
      } catch {
        if (!cancelled && !hasNewFix()) partnerLocationRequestMessage.value = 'Nie udało się połączyć z usługą lokalizacji.'
      }
    }, { immediate: true })

  let previousDevice = ''
  watch([deviceKey, needsPairingOnboarding, () => activePair.value?.pid], ([key, onboarding, pid]) => {
    if (key === undefined) return
    if (previousDevice && key !== previousDevice) void stopDuoLocation(false)
    previousDevice = key
    if (key && !onboarding && pid) void resumeSharing()
  }, { immediate: true })

  const refresh = () => {
    clock.value = Date.now()
    if (!needsPairingOnboarding.value) void resumeSharing()
  }
  const tick = setInterval(() => { clock.value = Date.now() }, 20_000)
  const setForeground = (active: boolean) => {
    foreground.value = active
    if (active) refresh()
  }
  const visibility = () => setForeground(!document.hidden)
  if (native) {
    let receivedAppStateEvent = false
    void App.addListener('appStateChange', ({ isActive }) => {
      receivedAppStateEvent = true
      setForeground(isActive)
    }).then(() => App.getState()).then(({ isActive }) => {
      if (!receivedAppStateEvent) setForeground(isActive)
    }).catch(() => {})
    void FirebaseMessaging.addListener('tokenReceived', ({ token }) => {
      if (!needsPairingOnboarding.value) void resumeSharing(token)
    }).catch(() => {})
  } else {
    document.addEventListener('visibilitychange', visibility)
  }
  if (import.meta.hot) import.meta.hot.dispose(() => {
    clearInterval(tick)
    document.removeEventListener('visibilitychange', visibility)
  })
})
