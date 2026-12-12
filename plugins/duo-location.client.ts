import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { computed, ref, watch, watchEffect } from 'vue'
import { authUser, isAuthLoading, isLoggingOut } from '~/composables/duo/state'
import { observeDuoLocation, retryLocationStop, stopDuoLocation, useDuoLocation } from '~/composables/useDuoLocation'
import { locationHistoryApi, nativeHistoryStatus, stopLocationHistory, type LocationHistoryStatus } from '~/composables/useDuoLocationHistory'
import { needsPairingOnboarding, useDuoPersonalization } from '~/composables/useDuoPersonalization'

export default defineNuxtPlugin(() => {
  const native = Capacitor.isNativePlatform()
  const foreground = ref(!native && !document.hidden)
  const route = useRouter().currentRoute
  const { nestCards } = useDuoPersonalization()
  const {
    mapVisible, positionsVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, activePair, deviceKey, clock, resumeSharing,
    sessionExpiresAt, nextLocationExpiry, localSharing, updatingSharing, theirPosition, requestPartnerLocation, partnerLocationRequest,
    partnerLocationRequestMessage, refreshLocationStatus, refreshSharingConsent
  } = useDuoLocation()
  const pairKey = computed(() => {
    const pair = activePair.value
    return !isAuthLoading.value && !isLoggingOut.value && !needsPairingOnboarding.value && pair?.pid && pair.own && pair.partner
      ? `${pair.uid}:${pair.pid}:${pair.own}:${pair.partner}` : ''
  })
  let partnerSession: string | undefined
  let automaticRetryAt = 0
  watch(pairKey, () => {
    partnerSession = undefined
    nextMapRequestAt.value = 0
    automaticRetryAt = 0
  })
  watch(() => theirPosition.value?.sessionVersion, version => {
    if (!version) return
    if (partnerSession && version !== partnerSession) {
      nextMapRequestAt.value = 0
      automaticRetryAt = 0
    }
    partnerSession = version
  })
  const previewVisible = computed(() => foreground.value && nestCards.value.includes('location') &&
    (route.value.path === '/tabs/nest' || route.value.path === '/tabs/nest/'))
  const mapInForeground = computed(() => foreground.value && mapVisible.value)
  const followRequests = computed(() => native && mapInForeground.value && positionsVisible.value)
  const followOwn = computed(() => foreground.value && (mapVisible.value || localSharing.value || updatingSharing.value))
  const followPartner = computed(() => mapInForeground.value || previewVisible.value)
  watch([pairKey, () => followOwn.value || followPartner.value], ([key, follow], _, onCleanup) => {
    const stop = observeDuoLocation(key && follow ? activePair.value : null, {
      own: followOwn, partner: followPartner, requests: followRequests
    })
    if (stop) onCleanup(stop)
  }, { immediate: true })

  const mapScope = computed(() => followRequests.value && pairKey.value)
  const online = ref(navigator.onLine)
  let generation = 0
  const fallbackMessage = ref('')
  const expectedRequest = ref<{ requestId?: string; expiresAt: number }>()
  const pendingRequest = computed(() => {
    const observed = partnerLocationRequest.value
    const expected = expectedRequest.value
    if (observed && (!expected || observed.requestId === expected.requestId || observed.expiresAt >= expected.expiresAt)) return observed
    return expected ? { ...expected, status: 'pending' as const } : null
  })
  watchEffect(() => {
    const request = pendingRequest.value
    mapRequestPending.value = Boolean(mapScope.value && request?.status === 'pending' && request.expiresAt > clock.value)
    if (!mapScope.value) partnerLocationRequestMessage.value = ''
    else if (mapRequestBusy.value) partnerLocationRequestMessage.value = 'Wysyłanie prośby o odczyt…'
    else if (fallbackMessage.value) partnerLocationRequestMessage.value = fallbackMessage.value
    else if (request?.status === 'pending') partnerLocationRequestMessage.value = request.expiresAt > clock.value
      ? 'Aktualizowanie lokalizacji…'
      : 'Urządzenie nie odpowiedziało na prośbę.'
    else if (request && clock.value - request.expiresAt < 15 * 60_000) {
      partnerLocationRequestMessage.value = {
        completed: '',
        'permission-denied': 'Brak wymaganych uprawnień na drugim telefonie.',
        'services-disabled': 'Usługi lokalizacji na drugim telefonie są wyłączone.',
        unavailable: 'Drugi telefon nie mógł ustalić położenia.',
        timeout: 'Urządzenie nie odpowiedziało na prośbę.'
      }[request.status]
    } else partnerLocationRequestMessage.value = ''
  })

  async function askForPosition(source: 'manual' | 'map') {
    const now = Date.now()
    if (!mapScope.value || mapRequestBusy.value || now < nextMapRequestAt.value ||
        (pendingRequest.value?.status === 'pending' && now < pendingRequest.value.expiresAt)) return
    if (source === 'map' && (automaticRetryAt > now || (theirPosition.value?.captured_at ?? 0) > now - 5 * 60_000)) return
    const attempt = generation
    fallbackMessage.value = ''
    expectedRequest.value = undefined
    clock.value = now
    mapRequestBusy.value = true
    try {
      const result = await requestPartnerLocation(source)
      if (attempt !== generation) return
      const retryAt = 'retryAt' in result ? result.retryAt ?? 0 : 0
      // Automatic requests have their own budget and must not block a manual refresh.
      if (source === 'manual') nextMapRequestAt.value = retryAt
      else automaticRetryAt = retryAt
      if (result.status === 'requested' || result.status === 'pending') {
        expectedRequest.value = { requestId: result.requestId, expiresAt: result.expiresAt ?? Date.now() + 120_000 }
      } else if (result.status === 'sharing-disabled') {
        fallbackMessage.value = 'Druga osoba nie udostępnia teraz swojej lokalizacji.'
        automaticRetryAt = Date.now() + 5 * 60_000
      } else if (result.status === 'unavailable') {
        fallbackMessage.value = 'Nie udało się wysłać prośby do drugiego telefonu. Spróbuj ponownie później.'
        automaticRetryAt = Date.now() + 5 * 60_000
      } else if (result.status === 'cooldown' && !pendingRequest.value && (result.firstFix || !retryAt)) {
        fallbackMessage.value = result.firstFix ? 'Czekam na pierwszy odczyt.' : 'Kolejna prośba będzie dostępna za chwilę.'
      }
    } catch {
      if (attempt === generation) {
        fallbackMessage.value = navigator.onLine
          ? 'Nie udało się połączyć z usługą lokalizacji. Spróbuj ponownie.'
          : 'Brak połączenia z internetem. Połącz się i spróbuj ponownie.'
        automaticRetryAt = Date.now() + 2 * 60_000
      }
    } finally {
      if (attempt === generation) mapRequestBusy.value = false
    }
  }
  watch([mapScope, online], ([scope, connected], _, onCleanup) => {
    generation++
    mapRequestBusy.value = false
    expectedRequest.value = undefined
    fallbackMessage.value = ''
    if (!scope || !connected) return
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const current = generation
      await askForPosition('map')
      if (current !== generation) return
      const freshUntil = (theirPosition.value?.captured_at ?? 0) + 5 * 60_000
      const next = Math.max(freshUntil, automaticRetryAt, nextMapRequestAt.value)
      timer = setTimeout(poll, Math.min(5 * 60_000, Math.max(60_000, next - Date.now())))
    }
    timer = setTimeout(poll, 400)
    onCleanup(() => {
      clearTimeout(timer)
    })
  }, { immediate: true, flush: 'sync' })
  watch(refreshAttempt, () => { void askForPosition('manual') })
  watch(() => theirPosition.value?.captured_at, (current, previous) => {
    if (current && current > (previous ?? 0)) fallbackMessage.value = ''
  })
  watch(() => partnerLocationRequest.value?.requestId, (request, previous) => {
    if (request && request !== previous) fallbackMessage.value = ''
  })

  let previousDevice = ''
  watch([deviceKey, needsPairingOnboarding, () => activePair.value?.pid], async ([key, onboarding, pid], _, onCleanup) => {
    if (key === undefined) return
    let cancelled = false
    onCleanup(() => { cancelled = true })
    const changed = previousDevice && key !== previousDevice
    previousDevice = key
    if (changed) {
      // Only a resolved account or partnership change invalidates the device's recording.
      if (native) void stopLocationHistory().catch(() => {})
      await stopDuoLocation(false)
    }
    if (!cancelled && key && !onboarding && pid) {
      void retryLocationStop().catch(() => {})
      void resumeSharing().finally(() => refreshSharingConsent().catch(() => {}))
    }
  }, { immediate: true })

  async function checkHistorySession(key: string) {
    const local = await nativeHistoryStatus()
    if (!local.expiresAt || deviceKey.value !== key) return
    if (!key || (local.uid && local.uid !== authUser.value?.id)) {
      await stopLocationHistory({ expectedExpiresAt: local.expiresAt })
      return
    }
    const server = await locationHistoryApi<LocationHistoryStatus>({ action: 'status' })
    if (deviceKey.value === key && (!server.recording || server.expiresAt !== local.expiresAt)) {
      await stopLocationHistory({ expectedExpiresAt: local.expiresAt })
    }
  }
  watch([foreground, deviceKey], ([visible, key]) => {
    if (native && visible && key !== undefined) void checkHistorySession(key).catch(() => {})
  }, { immediate: true })

  const refresh = () => {
    void retryLocationStop().catch(() => {})
    clock.value = Date.now()
    if (foreground.value) void refreshLocationStatus()
    if (!needsPairingOnboarding.value) void resumeSharing().finally(() => refreshSharingConsent().catch(() => {}))
  }
  const onOnline = () => {
    online.value = true
    refresh()
    if (native && foreground.value && deviceKey.value !== undefined) void checkHistorySession(deviceKey.value).catch(() => {})
  }
  const onOffline = () => { online.value = false }
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  let tick: ReturnType<typeof setInterval> | undefined
  watch(() => mapInForeground.value && positionsVisible.value ? 5_000 : previewVisible.value && theirPosition.value ? 60_000 : 0, interval => {
    clearInterval(tick)
    if (interval) {
      clock.value = Date.now()
      tick = setInterval(() => { clock.value = Date.now() }, interval)
    }
  }, { immediate: true })
  watch(nextLocationExpiry, (expiry, _, onCleanup) => {
    if (!expiry) return
    let timer: ReturnType<typeof setTimeout>
    const expire = () => {
      clock.value = Date.now()
      if (clock.value < expiry) timer = setTimeout(expire, Math.min(2_147_483_647, expiry - clock.value))
    }
    timer = setTimeout(expire, Math.min(2_147_483_647, Math.max(0, expiry - Date.now())))
    onCleanup(() => clearTimeout(timer))
  }, { immediate: true })
  watch([sessionExpiresAt, clock], ([expiry]) => {
    if (expiry && Date.now() >= expiry) void stopDuoLocation(false)
  })
  const setForeground = (active: boolean) => {
    if (active === foreground.value) return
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
      if (!needsPairingOnboarding.value || localSharing.value || updatingSharing.value) void resumeSharing(token)
    }).catch(() => {})
  } else {
    document.addEventListener('visibilitychange', visibility)
    if (foreground.value) void refreshLocationStatus()
  }
  if (import.meta.hot) import.meta.hot.dispose(() => {
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    clearInterval(tick)
    document.removeEventListener('visibilitychange', visibility)
  })
})
