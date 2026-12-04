import { translateAppError } from '~/utils/errorTranslator'
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { computed, ref, watch } from 'vue'
import { authUser, currentUser, isAuthLoading, isPaired, partnerUser, partnership } from '~/composables/duo/state'
import { useConfirm } from '~/composables/useConfirm'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'

export type DuoLocationPermission = 'always' | 'whenInUse' | 'granted' | 'denied' | 'prompt' | 'unknown'

export interface DuoPosition {
  latitude: number
  longitude: number
  accuracy: number
  captured_at: number
  sessionVersion?: string
  address?: { street?: string; number?: string; city?: string; country?: string }
}

export const nativeLocation = registerPlugin<{
  start(options: { grantId: string; requestBackground: boolean; movementToken?: string; initialCredential?: string; initialExpiresAt?: number }): Promise<void>
  stop(): Promise<void>
  status(): Promise<{ active: boolean; grantId?: string; revokeGrantId?: string; movement?: boolean; permission?: DuoLocationPermission }>
  locationPushToken(): Promise<{ token?: string | null; grantId?: string }>
  openSettings(): Promise<void>
  navigate(destination: Pick<DuoPosition, 'latitude' | 'longitude'>): Promise<void>
  setMapTouchExclusions(options: { zones: Array<{ left: number; top: number; right: number; bottom: number }> }): Promise<void>
}>('DuoLocation')

export function syncAndroidMapTouchExclusions(zones: Array<{ left: number; top: number; right: number; bottom: number }>) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
  void nativeLocation.setMapTouchExclusions({ zones }).catch(() => {})
}

const STORAGE_KEY = 'duonest_location_sharing_device'
const pendingKey = (key: string) => `duonest_location_stop:${key}`
const pendingStop = ref(false)
const mapVisible = ref(false)
const nextMapRequestAt = ref(0)
const mapRequestBusy = ref(false)
const refreshAttempt = ref(0)
const movement = ref(false)
let sessionVersion: string | undefined
const canStartLocation = () => isNative() || import.meta.dev
const ownShared = ref<DuoPosition | null>(null)
const partnerPosition = ref<DuoPosition | null>(null)
const sharing = ref(false)
const updatingSharing = ref(false)
const firstFixDeadline = ref(0)
let firstFixTimer: ReturnType<typeof setTimeout> | undefined
const ownLocationLoaded = ref(false)
const partnerLocationReadFailed = ref(false)
const sharingError = ref('')
const partnerLocationRequestMessage = ref('')
const permissionState = ref<DuoLocationPermission>('unknown')
const clock = ref(Date.now())
const isNative = () => Capacitor.isNativePlatform()
const nativePlatform = () => Capacitor.getPlatform()
let statusWatchersBound = false

const isLocationStatusOn = computed(() => sharing.value && Boolean(myPosition.value) &&
  (!isNative() || permissionState.value === 'always'))

const isLocationAttentionNeeded = computed(() => permissionState.value === 'denied' ||
  (isNative() && permissionState.value !== 'always'))

const locationStatusLabel = computed(() => {
  if (pendingStop.value && !sharing.value) return 'Oczekuje na usunięcie'
  if (permissionState.value === 'denied') return 'Zablokowana'
  if (sharing.value) {
    if (awaitingFirstFix.value) return 'Ustalam pozycję…'
    if (!myPosition.value) return ownLocationLoaded.value || firstFixDeadline.value
      ? 'Brak aktualnego odczytu'
      : 'Sprawdzam pozycję…'
    if (!isNative()) return 'Jednorazowy odczyt'
    return permissionState.value === 'always' ? (movement.value ? 'Przy zmianie miejsca' : 'Na żądanie') : 'Tylko w aplikacji'
  }
  if (permissionState.value === 'prompt') return 'Wymaga zgody'
  return 'Wyłączona'
})

const locationModeInfo = computed(() => {
  if (!isNative()) {
    return {
      title: 'Udostępnianie w przeglądarce',
      sub: !import.meta.dev ? 'Udostępnianie pozycji jest dostępne w aplikacji na iOS i Androidzie.' : 'Włączenie udostępniania zapisuje jeden odczyt. Odczyty na żądanie są dostępne w aplikacji na telefonie.'
    }
  }
  const perm = permissionState.value
  const backgroundLabel = nativePlatform() === 'ios' ? '„Zawsze”' : '„Zezwalaj cały czas”'
  if (perm === 'always') return {
    title: movement.value ? 'Aktualizacje przy zmianie miejsca' : 'Lokalizacja na żądanie',
    sub: movement.value ? 'Telefon udostępnia pozycję po większym przemieszczeniu i na prośbę drugiej osoby.' : 'Telefon wysyła pierwszy odczyt po włączeniu, a kolejne na prośbę drugiej osoby, także w tle.'
  }
  if (perm === 'denied') return {
    title: 'Brak dostępu do lokalizacji',
    sub: 'Zezwól na lokalizację w ustawieniach telefonu, aby udostępniać pozycję.'
  }
  return {
    title: 'Dostęp do lokalizacji w tle',
    sub: `W ustawieniach lokalizacji DuoNest wybierz ${backgroundLabel}, aby telefon mógł odpowiedzieć na prośbę w tle.`
  }
})

const locationSettingsButtonLabel = computed(() => nativePlatform() === 'ios'
  ? 'Ustawienia lokalizacji w iOS' : 'Ustawienia lokalizacji w Androidzie')

const activePair = computed(() => {
  const uid = authUser.value?.id
  return uid && isPaired.value
    ? { uid, pid: partnership.value?.id, own: currentUser.value.id, partner: partnerUser.value?.id }
    : null
})
const deviceKey = computed(() => {
  const uid = authUser.value?.id
  const pid = currentUser.value.partnership_id
  if (isAuthLoading.value) return undefined
  return uid && pid ? `${uid}:${pid}` : ''
})
const hasRememberedSharing = () => import.meta.client && Boolean(deviceKey.value && localStorage.getItem(STORAGE_KEY) === deviceKey.value)
const validPosition = (point: DuoPosition | null) => point && clock.value - point.captured_at < 24 * 60 * 60_000 ? point : null
const myPosition = computed(() => activePair.value ? validPosition(ownShared.value) : null)
const awaitingFirstFix = computed(() => sharing.value && clock.value < firstFixDeadline.value)
const canRetryFirstFix = computed(() => isNative() && sharing.value && !myPosition.value &&
  !awaitingFirstFix.value && (ownLocationLoaded.value || firstFixDeadline.value > 0) &&
  permissionState.value !== 'denied')
const theirPosition = computed(() => activePair.value ? validPosition(partnerPosition.value) : null)
const distance = computed(() => {
  const a = myPosition.value
  const b = theirPosition.value
  if (!a || !b) return null
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLng = (b.longitude - a.longitude) * rad
  const chord = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2
  return 6_371_008.8 * 2 * Math.asin(Math.sqrt(Math.min(1, chord)))
})

let sequence = 0
let renewedAt = 0
let registeredLocationPush = ''
async function syncLocationPush() {
  const pid = activePair.value?.pid
  if (nativePlatform() !== 'ios' || !sharing.value || !pid) return
  const { token, grantId } = await nativeLocation.locationPushToken()
  if (token === undefined || !grantId || pid !== activePair.value?.pid || !sharing.value) return
  const key = `${grantId}:${token}`
  if (key === registeredLocationPush) return
  const result = await getFirebaseBridge().callApi<{ enabled: boolean }>('/api/location/session', {
    action: 'registerLocationPush', platform: 'ios', partnershipId: pid, grantId, locationPushToken: token
  })
  if (result.enabled) registeredLocationPush = key
}
let registeredPushToken: string | undefined
let pendingPushRegistration: { token: string; revision: number } | undefined

async function getLocationPushRegistration(revision: number) {
  let timeout: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  const deadline = new Promise<undefined>(resolve => {
    timeout = setTimeout(() => {
      timedOut = true
      resolve(undefined)
    }, 5_000)
  })
  try {
    const registration = FirebaseMessaging.getToken().then(({ token }) => {
      if (token && timedOut && revision === sequence && pendingPushRegistration?.revision !== revision) void resumeSharing(token)
      return token || undefined
    }, () => undefined)
    return await Promise.race([registration, deadline])
  } finally {
    clearTimeout(timeout)
  }
}

function clearFirstFix() {
  clearTimeout(firstFixTimer)
  firstFixDeadline.value = 0
}

function waitForFirstFix(version: string | undefined) {
  clearFirstFix()
  clock.value = Date.now()
  if (version && myPosition.value?.sessionVersion === version) return
  const wait = 45_000
  firstFixDeadline.value = clock.value + wait
  firstFixTimer = setTimeout(() => { clock.value = Date.now() }, wait)
}

function fromBrowser(position: GeolocationPosition): DuoPosition {
  const { latitude, longitude, accuracy } = position.coords
  return { latitude, longitude, accuracy, captured_at: position.timestamp }
}

function browserGeolocation() {
  if (!navigator.geolocation) throw new Error('Przeglądarka nie udostępnia lokalizacji.')
  return navigator.geolocation
}

const browserOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 10_000 }
const geoError = (error: GeolocationPositionError) => new Error(error.code === 1
  ? 'Zezwól przeglądarce na dostęp do lokalizacji.'
  : 'Nie udało się ustalić pozycji. Spróbuj ponownie.')

async function startBrowser(token: string, revision: number) {
  const point = await new Promise<GeolocationPosition>((resolve, reject) => {
    browserGeolocation().getCurrentPosition(resolve, error => reject(geoError(error)), browserOptions)
  })
  if (revision !== sequence) return
  const response = await fetch('/api/location/update', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fromBrowser(point)),
    signal: AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw new Error('Nie udało się wysłać pozycji.')
}

async function requestPartnerLocation() {
  const pid = activePair.value?.pid
  if (!pid) return { status: 'unavailable' } as const
  return getFirebaseBridge().callApi<{ status: 'requested' | 'recent' | 'cooldown' | 'unavailable' }>(
    '/api/location/request', { partnershipId: pid }
  )
}

async function refreshLocationStatus() {
  if (!import.meta.client) return
  if (isNative()) {
    const status = await nativeLocation.status().catch(() => null)
    if (!status) return
    movement.value = status.active && status.movement === true
    if (status.permission) permissionState.value = status.permission
    return
  }
  try {
    const result = await navigator.permissions?.query({ name: 'geolocation' as PermissionName })
    if (result) permissionState.value = result.state
  } catch {
    // Some browsers do not expose navigator.permissions for geolocation.
  }
}

async function openLocationSettings() {
  if (!isNative()) return
  await nativeLocation.openSettings()
}

function bindStatusWatchers() {
  if (!import.meta.client || statusWatchersBound) return
  statusWatchersBound = true
  void refreshLocationStatus()
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshLocationStatus()
  })
  if (isNative()) {
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void refreshLocationStatus()
    }).catch(() => {})
  }
}

async function stopLocal() {
  ++sequence
  sharing.value = false
  movement.value = false
  sessionVersion = undefined
  clearFirstFix()
  renewedAt = 0
  registeredLocationPush = ''
  registeredPushToken = undefined
  pendingPushRegistration = undefined
  if (isNative()) await nativeLocation.stop().catch(() => {})
}

async function deliverLocationStop(key: string) {
  const stored = localStorage.getItem(pendingKey(key))
  if (!stored) return
  if (key === deviceKey.value) pendingStop.value = true
  const scope = JSON.parse(stored)
  if (scope.grantId && scope.uid) {
    const response = await fetch('/api/location/revoke-device', {
      method: 'POST', headers: { Authorization: `Bearer ${scope.grantId}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: scope.uid }), redirect: 'error', signal: AbortSignal.timeout(10_000)
    })
    if (response.status !== 204) throw new Error('Nie udało się potwierdzić zatrzymania.')
  } else {
    if (key !== deviceKey.value) return
    await getFirebaseBridge().callApi('/api/location/session', { action: 'stop', ...scope })
  }
  if (localStorage.getItem(pendingKey(key)) === stored) {
    localStorage.removeItem(pendingKey(key))
    if (key === deviceKey.value) pendingStop.value = false
    if (key === deviceKey.value && sharingError.value.startsWith('Telefon przestał')) sharingError.value = ''
  }
}

export function retryLocationStop() {
  const key = deviceKey.value
  pendingStop.value = Boolean(key && localStorage.getItem(pendingKey(key)))
  const prefix = pendingKey('')
  return Promise.all(Object.keys(localStorage).filter(k => k.startsWith(prefix))
    .map(k => deliverLocationStop(k.slice(prefix.length))))
}

export async function stopDuoLocation(revoke: boolean, explicit = false) {
  if (!import.meta.client) return
  const remembered = localStorage.getItem(STORAGE_KEY)
  const key = deviceKey.value
  const pid = currentUser.value.partnership_id
  if (explicit && key && !sharing.value && remembered !== key && localStorage.getItem(pendingKey(key))) {
    await deliverLocationStop(key)
    return
  }
  let grantId = key && localStorage.getItem(`${STORAGE_KEY}:grant:${key}`)
  if (!grantId && isNative() && revoke && remembered === key) {
    const status = await nativeLocation.status().catch(() => null)
    grantId = status?.revokeGrantId || status?.grantId
  }
  const version = ownShared.value?.sessionVersion ?? sessionVersion ?? (key && localStorage.getItem(`${STORAGE_KEY}:version:${key}`))
  const shouldRevoke = revoke && key && (explicit || remembered === key || (updatingSharing.value && grantId))
  if (shouldRevoke && (grantId || version)) {
    pendingStop.value = true
    localStorage.setItem(pendingKey(key), JSON.stringify(grantId ? { grantId, uid: authUser.value?.id } : { sessionVersion: version, partnershipId: pid }))
  }
  localStorage.removeItem(STORAGE_KEY)
  if (key) {
    localStorage.removeItem(`${STORAGE_KEY}:grant:${key}`)
    localStorage.removeItem(`${STORAGE_KEY}:version:${key}`)
  }
  await stopLocal()
  if (shouldRevoke && key === deviceKey.value) {
    if (localStorage.getItem(pendingKey(key))) await deliverLocationStop(key)
    else await getFirebaseBridge().callApi('/api/location/session', { action: 'stop', partnershipId: pid })
  }
}

async function startSharing(action: 'start' | 'resume', newPushToken?: string, enableMovement = false, retryInitialFix = false) {
  const pid = activePair.value?.pid
  const key = deviceKey.value
  if (!canStartLocation() || updatingSharing.value || !pid || !key) return
  const uid = authUser.value?.id
  const revision = ++sequence
  updatingSharing.value = true
  sharingError.value = ''
  let issued = false
  try {
    const platform = nativePlatform()
    if (action === 'start' && (platform === 'android' || enableMovement)) {
      const { confirm } = useConfirm()
      if (!await confirm({
        title: 'Udostępnianie lokalizacji w tle',
        message: enableMovement ? 'Po większej zmianie miejsca telefon będzie automatycznie udostępniać Twoją pozycję osobie z pary, także przy zablokowanym ekranie. Możesz to wyłączyć w ustawieniach Gniazdka.' : 'DuoNest udostępni pierwszy odczyt po włączeniu, a kolejne na prośbę osoby z Twojej pary, także w tle. Ta osoba zobaczy ostatni odczyt na mapie i w widgecie. Udostępnianie możesz wyłączyć w każdej chwili.',
        confirmText: 'Kontynuuj',
        type: 'info'
      })) return false
    }
    if (revision !== sequence || key !== deviceKey.value) return
    if (action === 'start' && isNative()) {
      const { permission } = await nativeLocation.status()
      if (permission === 'denied') throw new Error('Zezwól na lokalizację w ustawieniach telefonu.')
    }
    if (revision !== sequence || key !== deviceKey.value) return
    const pushToken = isNative() ? newPushToken ?? await getLocationPushRegistration(revision) : undefined
    if (revision !== sequence || key !== deviceKey.value) return
    const nativeGrant = action === 'resume' && isNative() ? (await nativeLocation.status()).grantId : undefined
    if (revision !== sequence || key !== deviceKey.value) return
    const result = await getFirebaseBridge().callApi<{ enabled: boolean; token?: string; grantId?: string; movementToken?: string; sessionVersion?: string; initialFixExpiresAt?: number }>('/api/location/session', {
      action, partnershipId: pid, platform, pushToken,
      grantId: nativeGrant || undefined,
      deviceBound: isNative(), movement: enableMovement,
      ...(retryInitialFix ? { retryInitialFix: true } : {})
    })
    if (revision !== sequence || key !== deviceKey.value) {
      if (result.enabled && result.grantId && action === 'start') {
        localStorage.setItem(pendingKey(key), JSON.stringify({ uid, grantId: result.grantId }))
        await deliverLocationStop(key)
      }
      return
    }
    if (!result.enabled || !result.token) {
      await stopDuoLocation(false)
      return
    }
    issued = true
    sessionVersion = result.sessionVersion
    if (sessionVersion) localStorage.setItem(`${STORAGE_KEY}:version:${key}`, sessionVersion)
    if (isNative()) {
      if (!result.grantId) throw new Error('Serwer nie udostępnia jeszcze lokalizacji na żądanie.')
      localStorage.setItem(`${STORAGE_KEY}:grant:${key}`, result.grantId)
      if (enableMovement && !result.movementToken) throw new Error('Serwer nie obsługuje jeszcze aktualizacji przy zmianie miejsca.')
      await nativeLocation.start({
        movementToken: result.movementToken,
        grantId: result.grantId,
        requestBackground: action === 'start',
        ...(result.initialFixExpiresAt
          ? { initialCredential: result.token, initialExpiresAt: result.initialFixExpiresAt } : {})
      })
    } else await startBrowser(result.token, revision)
    if (revision !== sequence || key !== deviceKey.value) {
      if (isNative()) await nativeLocation.stop().catch(() => {})
      return
    }
    localStorage.setItem(STORAGE_KEY, key)
    if (result.initialFixExpiresAt || retryInitialFix) waitForFirstFix(sessionVersion)
    sharing.value = true
    void syncLocationPush().catch(() => {})
    registeredPushToken = action === 'start' ? pushToken : pushToken ?? registeredPushToken
    renewedAt = Date.now()
  } catch (err) {
    if (revision === sequence) {
      if (action === 'start' && issued) await stopDuoLocation(true, true).catch(() => {})
      sharingError.value = translateAppError(err, 'Nie udało się włączyć udostępniania. Spróbuj ponownie.')
    }
  } finally {
    updatingSharing.value = false
    void refreshLocationStatus()
    const pending = pendingPushRegistration
    pendingPushRegistration = undefined
    if (pending?.revision === revision && revision === sequence && key === deviceKey.value &&
        pending.token !== registeredPushToken) void resumeSharing(pending.token)
  }
}

async function resumeSharing(newPushToken?: string) {
  if (!isNative()) return
  if (updatingSharing.value) {
    if (newPushToken) pendingPushRegistration = { token: newPushToken, revision: sequence }
    return
  }
  if (!hasRememberedSharing()) return
  const sinceRenewal = Date.now() - renewedAt
  const needsPushRegistration = !registeredPushToken && sinceRenewal >= 60_000
  if (sharing.value && !needsPushRegistration && (!newPushToken || newPushToken === registeredPushToken) && sinceRenewal < 20 * 60 * 60_000) {
    const revision = sequence
    const status = await nativeLocation.status().catch(() => null)
    if (revision !== sequence || !hasRememberedSharing()) return
    if (status?.permission) permissionState.value = status.permission
    if (status?.active) {
      void syncLocationPush().catch(() => {})
      return
    }
    sharing.value = false
  }
  return startSharing('resume', newPushToken)
}

export function observeDuoLocation(pair: typeof activePair.value) {
  ownShared.value = partnerPosition.value = null
  ownLocationLoaded.value = false
  partnerLocationReadFailed.value = false
  if (!pair?.pid || !pair.own || !pair.partner) return
  const collection = `partnership_locations/${pair.pid}/location_fixes`
  const bridge = getFirebaseBridge()
  function listen(profileId: string, target: typeof ownShared) {
    let retry: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => void) | undefined
    let delay = 30_000
    const connect = () => {
      clearTimeout(retry)
      retry = undefined
      unsubscribe?.()
      unsubscribe = bridge.observeDocument(collection, profileId, data => {
        target.value = data
        delay = 30_000
        if (target === partnerPosition) partnerLocationReadFailed.value = false
        if (target === ownShared) {
          ownLocationLoaded.value = true
          if (data?.sessionVersion && data.sessionVersion === sessionVersion) clearFirstFix()
        }
        if (target === ownShared && data?.sessionVersion && sessionVersion && sessionVersion !== data.sessionVersion &&
            sharing.value && !updatingSharing.value) void stopDuoLocation(false)
      }, error => {
        target.value = null
        if (target === partnerPosition) partnerLocationReadFailed.value = error.code !== 'permission-denied'
        if (target === ownShared) ownLocationLoaded.value = true
        // A permission-denied snapshot expires permanently. Try again in case sharing resumes.
        retry = setTimeout(connect, delay)
        delay = Math.min(delay * 2, 15 * 60_000)
      })
    }
    connect()
    const onOpen = watch(mapVisible, visible => {
      if (visible && retry !== undefined) connect()
    })
    return {
      connect,
      stop: () => { onOpen(); clearTimeout(retry); unsubscribe?.() }
    }
  }
  const mine = listen(pair.own, ownShared)
  const theirs = listen(pair.partner, partnerPosition)
  let revision: number | undefined
  const stopRevision = bridge.observeDocument('partnership_locations', pair.pid, data => {
    if (data?.initial_fix_revision === revision) return
    revision = data?.initial_fix_revision
    mine.connect()
    theirs.connect()
  })
  return () => { stopRevision(); mine.stop(); theirs.stop() }
}

export function useDuoLocation() {
  bindStatusWatchers()
  return {
    mapVisible, nextMapRequestAt, mapRequestBusy, refreshAttempt, movement, pendingStop, canStartLocation: canStartLocation(),
    startMovement: () => startSharing('start', undefined, true),
    activePair, deviceKey, clock, ownShared, myPosition, theirPosition, distance, sharing, updatingSharing, sharingError, awaitingFirstFix, canRetryFirstFix,
    permissionState, isLocationNativeApp: isNative(),
    isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
    refreshLocationStatus, hasRememberedSharing, requestPartnerLocation, partnerLocationRequestMessage, partnerLocationReadFailed,
    openLocationSettings,
    startSharing: () => startSharing('start'),
    retryFirstFix: () => canRetryFirstFix.value && startSharing('resume', undefined, false, true),
    resumeSharing,
    stopSharing: async () => {
      sharingError.value = ''
      try {
        await stopDuoLocation(true, true)
      } catch {
        sharingError.value = 'Telefon przestał wysyłać pozycję. Połącz się z internetem, aby usunąć ostatni odczyt.'
        throw new Error(sharingError.value)
      } finally {
        void refreshLocationStatus()
      }
    }
  }
}
