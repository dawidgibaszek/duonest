import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { ref, watch } from 'vue'
import { authSession, currentUser, isAuthLoading, isLoggingOut, partnerDoodle, partnerDoodleLoaded, partnerUser, partnership } from '~/composables/duo/state'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { useDuoLocation } from '~/composables/useDuoLocation'
import { needsPairingOnboarding, useDuoPersonalization } from '~/composables/useDuoPersonalization'
import { calculatePetCare, getPetStatus } from '~/functions/src/petCare'
import { PET_SPECIES, resolvePetSpecies } from '~/functions/src/petSpecies'
import { featurePath } from '~/utils/duoPersonalization'
import { DuoWidget, getWidgetCredential, nativeWidgetSession, queueWidgetRevocation, retryWidgetRevocations, UPLOADED_WIDGET_PUSH_KEY, type DuoWidgetSession } from '~/utils/iosWidgetAccess'

const ignore = () => {}

export default defineNuxtPlugin(() => {
  if (!Capacitor.isNativePlatform()) return
  const isIos = Capacitor.getPlatform() === 'ios'
  const flushRevocations = () => { void retryWidgetRevocations() }
  flushRevocations()
  const { theirPosition, mapVisible } = useDuoLocation()
  const bridge = getFirebaseBridge()
  const { isFeatureEnabled } = useDuoPersonalization()
  const router = useRouter()
  let active = true
  let confirmedAccess: { key: string; credential: string; renewedAt: number } | null = null
  let accessInFlight = false
  let checkAgain = false
  let retryDelay = 5_000
  let accessTimer: ReturnType<typeof setTimeout> | undefined
  let sessionQueue: Promise<void> = Promise.resolve()

  function sessionMatches(key: string | null) {
    if (isAuthLoading.value || isLoggingOut.value) return false
    const user = bridge.auth.currentUser
    const pid = partnership.value?.id
    if (!user) return key === null && !authSession.value
    if (!authSession.value?.access_token || currentUser.value.auth_user_id !== user.uid) return false
    if (key === null) return !pid && !currentUser.value.partnership_id
    const profileId = currentUser.value.id
    return !needsPairingOnboarding.value && !!profileId && pid === currentUser.value.partnership_id && key === `${user.uid}:${pid}:${profileId}`
  }

  function queueSession(session: DuoWidgetSession, key: string | null) {
    sessionQueue = sessionQueue.catch(ignore).then(async () => {
      if (!sessionMatches(key)) return
      await DuoWidget.setSession(session)
      nativeWidgetSession.value = key
      if (key) {
        await pushDoodle()
        await pushPet()
        if (!isIos && session.credential) void DuoWidget.refresh?.().catch(ignore)
      }
    })
    return sessionQueue
  }

  function pushDoodle() {
    if (!activeWidgetSession() || !partnerDoodleLoaded.value) return
    const nest = partnership.value
    const uid = bridge.auth.currentUser?.uid
    if (!nest || !uid) return
    const profileId = currentUser.value.id
    if (nest.partner1_id !== profileId && nest.partner2_id !== profileId) return
    const partnerId = nest.partner1_id === profileId ? nest.partner2_id : nest.partner1_id
    if (!partnerId || partnerId === profileId) return
    const drawing = partnerDoodle.value
    if (drawing && (drawing.partnership_id !== nest.id || drawing.author_id !== partnerId)) return
    const update = {
      uid, profileId, partnershipId: nest.id,
      doodle: drawing?.strokes.length
        ? { id: drawing.id, updated_at: drawing.updated_at, author_name: drawing.author_name, strokes: drawing.strokes }
        : null
    }
    return DuoWidget.setDoodle(update).catch(ignore)
  }

  function sessionIdentity(user: NonNullable<typeof bridge.auth.currentUser>, pid: string) {
    return {
      uid: user.uid, profileId: currentUser.value.id, partnershipId: pid, partnerName: partnerUser.value?.name || ''
    }
  }

  function pushPet() {
    const user = bridge.auth.currentUser
    const nest = partnership.value
    if (!activeWidgetSession() || !user || !nest) return
    const enabled = isFeatureEnabled('pet')
    const state = enabled ? nest.pet_care : undefined
    if (enabled && !state) return
    const status = state && getPetStatus(calculatePetCare(state, Date.now()).stats, state.sleeping)
    return DuoWidget.setPet({
      ...sessionIdentity(user, nest.id),
      pet: state && status ? {
        name: nest.pet_name?.trim() || PET_SPECIES[resolvePetSpecies(state.species)].label,
        mood: status.label,
        animation: status.mood,
        sleeping: Boolean(state.sleeping),
        species: resolvePetSpecies(state.species),
        revision: nest.pet_wardrobe_revision ?? 0
      } : null
    }).catch(ignore)
  }

  async function syncWidgetAccess() {
    clearTimeout(accessTimer)
    if (!active || isAuthLoading.value || isLoggingOut.value) return
    if (accessInFlight) {
      checkAgain = true
      return
    }
    const user = bridge.auth.currentUser
    const pid = partnership.value?.id
    if (!user || currentUser.value.auth_user_id !== user.uid || !pid) return
    const key = `${user.uid}:${pid}:${currentUser.value.id}`
    if (!sessionMatches(key)) return
    accessInFlight = true
    let delay = 0
    try {
      const credential = getWidgetCredential(user.uid)
      const { valid } = await DuoWidget.hasReadAccess({ uid: user.uid, partnershipId: pid })
      if (!isCurrent()) return
      if (!valid || confirmedAccess?.key !== key || confirmedAccess.credential !== credential ||
          Date.now() - confirmedAccess.renewedAt > 12 * 60 * 60_000) {
        const result = await bridge.callApi<{ success: boolean }>('/api/widget/session', { token: credential })
        if (!result?.success) return
        if (isLoggingOut.value || bridge.auth.currentUser?.uid !== user.uid) {
          void queueWidgetRevocation(credential)
          return
        }
        if (!isCurrent()) return
        await queueSession({ ...sessionIdentity(user, pid), credential }, key)
        if (!isCurrent()) return
        confirmedAccess = { key, credential, renewedAt: Date.now() }
      }
      // Recheck long-running foreground sessions, even without an auth change.
      delay = 60 * 60_000
      if (!isIos) return
      // WidgetKit may provide a token after the widget is added.
      delay = 60_000
      const { token, environment } = await DuoWidget.getPushToken()
      if (!token || !isCurrent()) return
      delay = 5 * 60_000
      const marker = `${key}:${environment}:${token}`
      if (localStorage.getItem(UPLOADED_WIDGET_PUSH_KEY) === marker) return
      const response = await bridge.callApi<{ success: boolean }>('/api/push/subscribe', { widgetPushToken: token, environment })
      if (response?.success && isCurrent()) localStorage.setItem(UPLOADED_WIDGET_PUSH_KEY, marker)
      else delay = 0
    } catch (error) {
      delay = 0
      if (import.meta.dev) console.warn('[Widget] Could not register the widget', (error as { status?: number })?.status)
    } finally {
      accessInFlight = false
      if (checkAgain) {
        checkAgain = false
        void syncWidgetAccess()
      } else if (active && isCurrent()) {
        accessTimer = setTimeout(syncWidgetAccess, delay || retryDelay)
        retryDelay = delay ? 5_000 : Math.min(retryDelay * 2, 5 * 60_000)
      }
    }

    function isCurrent() {
      return bridge.auth.currentUser === user && sessionMatches(key)
    }
  }

  watch(
    () => [isAuthLoading.value, isLoggingOut.value, authSession.value?.access_token, partnership.value?.id, partnerUser.value?.name, currentUser.value.auth_user_id, currentUser.value.id, currentUser.value.partnership_id, needsPairingOnboarding.value] as const,
    ([loading, loggingOut, accessToken, pid, , , , , onboarding]) => {
      if (loading || loggingOut) return
      const user = bridge.auth.currentUser
      if (!accessToken || !user || !pid || currentUser.value.auth_user_id !== user.uid) {
        confirmedAccess = null
        clearTimeout(accessTimer)
        void queueSession({}, null).catch(ignore)
        return
      }
      if (onboarding) return
      const key = `${user.uid}:${pid}:${currentUser.value.id}`
      void queueSession(sessionIdentity(user, pid), key).catch(ignore)
      void syncWidgetAccess()
    },
    { immediate: true }
  )

  const widgetRoutes = new Map([
    ['com.belka.duonest://location/open', '/tabs/nest?location=open'],
    ['com.belka.duonest://pet/open', featurePath('pet')],
    ['com.belka.duonest://doodle/open', featurePath('drawing') + '?day=today']
  ])
  const pendingWidgetRoute = ref('')
  function openWidget(url?: string) {
    const destination = url && widgetRoutes.get(url)
    if (destination) pendingWidgetRoute.value = destination
  }
  // The splash, sign-in and pairing flows all hand off to /tabs after restoring the session.
  watch([pendingWidgetRoute, () => router.currentRoute.value.path, isAuthLoading], ([target, path, loading]) => {
    if (!target || loading || !path.startsWith('/tabs/')) return
    pendingWidgetRoute.value = ''
    void router.push(target).catch(ignore)
  }, { flush: 'post' })
  let receivedLiveUrl = false
  void App.addListener('appUrlOpen', ({ url }) => {
    receivedLiveUrl = true
    openWidget(url)
  }).then(() => App.getLaunchUrl()).then(result => {
    if (!receivedLiveUrl) openWidget(result?.url)
  }).catch(ignore)
  watch(() => [partnership.value?.pet_care, partnership.value?.pet_name, partnership.value?.pet_wardrobe_revision, isFeatureEnabled('pet')], () => {
    sessionQueue = sessionQueue.catch(ignore).then(pushPet)
  })
  function resume() {
    if (!active) return
    flushRevocations()
    sessionQueue = sessionQueue.catch(ignore).then(pushPet)
    void syncWidgetAccess()
    if (!isIos && activeWidgetSession()) void DuoWidget.refresh?.().catch(ignore)
  }
  window.addEventListener('online', resume)
  const lifecycle = App.addListener('appStateChange', ({ isActive }) => {
    active = isActive
    if (active) resume()
    else clearTimeout(accessTimer)
  })
  void lifecycle.catch(ignore)
  if (import.meta.hot) import.meta.hot.dispose(() => {
    active = false
    clearTimeout(accessTimer)
    window.removeEventListener('online', resume)
    void lifecycle.then(listener => listener.remove()).catch(ignore)
  })

  let lastLocationRead = ''
  watch([() => theirPosition.value?.captured_at, mapVisible], ([capturedAt, mapOpen]) => {
    if (!mapOpen || !capturedAt || !active || !activeWidgetSession()) return
    const key = `${nativeWidgetSession.value}:${capturedAt}`
    if (key === lastLocationRead) return
    lastLocationRead = key
    void DuoWidget.refreshLocation().catch(ignore)
  })

  watch([partnerDoodle, partnerDoodleLoaded, () => partnership.value?.partner1_id, () => partnership.value?.partner2_id], () => {
    sessionQueue = sessionQueue.catch(ignore).then(pushDoodle)
  })

  function activeWidgetSession() {
    return nativeWidgetSession.value && sessionMatches(nativeWidgetSession.value)
  }
})
