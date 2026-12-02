import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { computed, ref } from 'vue'
import { authUser, currentUser, isAuthLoading, isPaired, partnerUser, partnership } from '~/composables/duo/state'
import { useConfirm } from '~/composables/useConfirm'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'

export type DuoLocationPermission = 'always' | 'whenInUse' | 'granted' | 'denied' | 'prompt' | 'unknown'

export interface DuoPosition {
  latitude: number
  longitude: number
  accuracy: number
  captured_at: number
  address?: { street?: string; number?: string; city?: string; country?: string }
}

export const nativeLocation = registerPlugin<{
  start(options: { grantId: string; requestBackground: boolean; initialCredential?: string; initialExpiresAt?: number }): Promise<void>
  stop(): Promise<void>
  status(): Promise<{ active: boolean; permission?: DuoLocationPermission }>
  openSettings(): Promise<void>
  navigate(destination: Pick<DuoPosition, 'latitude' | 'longitude'>): Promise<void>
  setMapTouchExclusions(options: { zones: Array<{ left: number; top: number; right: number; bottom: number }> }): Promise<void>
}>('DuoLocation')

export function syncAndroidMapTouchExclusions(zones: Array<{ left: number; top: number; right: number; bottom: number }>) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
  void nativeLocation.setMapTouchExclusions({ zones }).catch(() => {})
}

const STORAGE_KEY = 'duonest_location_sharing_device'
const ownShared = ref<DuoPosition | null>(null)
const partnerPosition = ref<DuoPosition | null>(null)
const sharing = ref(false)
const updatingSharing = ref(false)
const firstFixDeadline = ref(0)
const sharingError = ref('')
const partnerLocationRequestMessage = ref('')
const permissionState = ref<DuoLocationPermission>('unknown')
const clock = ref(Date.now())
const isNative = () => Capacitor.isNativePlatform()
const nativePlatform = () => Capacitor.getPlatform()
let statusWatchersBound = false

const isLocationStatusOn = computed(() => sharing.value && (!isNative() || permissionState.value === 'always'))

const isLocationAttentionNeeded = computed(() => permissionState.value === 'denied' ||
  (isNative() && permissionState.value !== 'always'))

const locationStatusLabel = computed(() => {
  if (permissionState.value === 'denied') return 'Zablokowana'
  if (sharing.value) {
    if (!isNative()) return 'Jednorazowy odczyt'
    return permissionState.value === 'always' ? 'Na żądanie' : 'Tylko w aplikacji'
  }
  if (permissionState.value === 'prompt') return 'Wymaga zgody'
  return 'Wyłączona'
})

const locationModeInfo = computed(() => {
  if (!isNative()) {
    return {
      title: 'Udostępnianie w przeglądarce',
      sub: 'Włączenie udostępniania zapisuje jeden odczyt. Odczyty na żądanie są dostępne w aplikacji na telefonie.'
    }
  }
  const perm = permissionState.value
  const backgroundLabel = nativePlatform() === 'ios' ? '„Zawsze”' : '„Zezwalaj cały czas”'
  if (perm === 'always') return {
    title: 'Lokalizacja na żądanie',
    sub: 'Telefon wysyła pierwszy odczyt po włączeniu, a kolejne na prośbę drugiej osoby, także w tle.'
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
const awaitingFirstFix = computed(() => sharing.value && !myPosition.value && clock.value < firstFixDeadline.value)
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
let registeredPushToken: string | undefined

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
  firstFixDeadline.value = 0
  renewedAt = 0
  registeredPushToken = undefined
  if (isNative()) await nativeLocation.stop().catch(() => {})
}

export async function stopDuoLocation(revoke: boolean, explicit = false) {
  if (!import.meta.client) return
  const remembered = localStorage.getItem(STORAGE_KEY)
  const wasActive = sharing.value || updatingSharing.value || ownShared.value || remembered?.startsWith(`${authUser.value?.id}:`)
  localStorage.removeItem(STORAGE_KEY)
  await stopLocal()
  if (revoke && (wasActive || explicit)) await getFirebaseBridge().callApi('/api/location/session', { action: 'stop' })
}

async function startSharing(action: 'start' | 'resume', newPushToken?: string) {
  const pid = activePair.value?.pid
  const key = deviceKey.value
  if (updatingSharing.value || !pid || !key) return
  const revision = ++sequence
  updatingSharing.value = true
  sharingError.value = ''
  let issued = false
  try {
    const platform = nativePlatform()
    if (action === 'start' && platform === 'android') {
      const { confirm } = useConfirm()
      if (!await confirm({
        title: 'Udostępnianie lokalizacji w tle',
        message: 'DuoNest udostępni pierwszy odczyt po włączeniu, a kolejne na prośbę osoby z Twojej pary, także w tle. Ta osoba zobaczy ostatni odczyt na mapie i w widgecie. Udostępnianie możesz wyłączyć w każdej chwili.',
        confirmText: 'Kontynuuj',
        type: 'info'
      })) return false
    }
    if (revision !== sequence || key !== deviceKey.value) return
    const pushToken = isNative() ? newPushToken ?? (await FirebaseMessaging.getToken()).token : undefined
    if (isNative() && !pushToken) throw new Error('Nie udało się połączyć telefonu z usługą lokalizacji.')
    if (revision !== sequence || key !== deviceKey.value) return
    const result = await getFirebaseBridge().callApi<{ enabled: boolean; token?: string; grantId?: string; initialFixExpiresAt?: number }>('/api/location/session', {
      action, partnershipId: pid, platform, pushToken
    })
    if (revision !== sequence || (deviceKey.value !== undefined && key !== deviceKey.value)) return
    if (!result.enabled || !result.token) {
      await stopDuoLocation(false)
      return
    }
    issued = true
    if (isNative()) {
      if (!result.grantId) throw new Error('Serwer nie udostępnia jeszcze lokalizacji na żądanie.')
      await nativeLocation.start({
        grantId: result.grantId,
        requestBackground: action === 'start',
        ...(action === 'start' && result.initialFixExpiresAt
          ? { initialCredential: result.token, initialExpiresAt: result.initialFixExpiresAt } : {})
      })
    } else await startBrowser(result.token, revision)
    if (revision !== sequence || (deviceKey.value !== undefined && key !== deviceKey.value)) {
      if (isNative()) await nativeLocation.stop().catch(() => {})
      return
    }
    localStorage.setItem(STORAGE_KEY, key)
    if (platform === 'android' && action === 'start' && result.initialFixExpiresAt) {
      firstFixDeadline.value = Date.now() + 40_000
    }
    sharing.value = true
    registeredPushToken = pushToken
    renewedAt = Date.now()
  } catch (err) {
    if (revision === sequence) {
      if (action === 'start' && issued) await stopDuoLocation(true).catch(() => {})
      sharingError.value = err instanceof Error ? err.message : 'Nie udało się włączyć udostępniania.'
    }
  } finally {
    updatingSharing.value = false
    void refreshLocationStatus()
  }
}

export function observeDuoLocation(pair: typeof activePair.value) {
  ownShared.value = partnerPosition.value = null
  if (!pair?.pid || !pair.own || !pair.partner) return
  const collection = `partnership_locations/${pair.pid}/location_fixes`
  const bridge = getFirebaseBridge()
  function listen(profileId: string, target: typeof ownShared) {
    let retry: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => void) | undefined
    const connect = () => {
      clearTimeout(retry)
      retry = undefined
      unsubscribe?.()
      unsubscribe = bridge.observeDocument(collection, profileId, data => { target.value = data }, () => {
        target.value = null
        // A permission-denied snapshot expires permanently. Try again in case sharing resumes.
        retry = setTimeout(connect, 30_000)
      })
    }
    connect()
    return {
      connect,
      stop: () => { clearTimeout(retry); unsubscribe?.() }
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
    activePair, deviceKey, clock, ownShared, myPosition, theirPosition, distance, sharing, updatingSharing, sharingError, awaitingFirstFix,
    permissionState, isLocationNativeApp: isNative(),
    isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
    refreshLocationStatus, hasRememberedSharing, requestPartnerLocation, partnerLocationRequestMessage,
    openLocationSettings,
    startSharing: () => startSharing('start'),
    resumeSharing: async (newPushToken?: string) => {
      if (!isNative() || !hasRememberedSharing()) return
      if (sharing.value && (!newPushToken || newPushToken === registeredPushToken) && Date.now() - renewedAt < 20 * 60 * 60_000) {
        const status = await nativeLocation.status().catch(() => null)
        if (status?.permission) permissionState.value = status.permission
        if (status?.active) return
        sharing.value = false
      }
      return startSharing('resume', newPushToken)
    },
    stopSharing: async () => {
      sharingError.value = ''
      try {
        await stopDuoLocation(true, true)
        ownShared.value = null
      } catch {
        sharingError.value = 'Telefon przestał wysyłać pozycję. Połącz się z internetem, aby usunąć ostatni odczyt.'
        throw new Error(sharingError.value)
      } finally {
        void refreshLocationStatus()
      }
    }
  }
}
