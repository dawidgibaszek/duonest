import { translateAppError } from '~/utils/errorTranslator'
import { Capacitor } from '@capacitor/core'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { FirebaseMessaging } from '@capacitor-firebase/messaging'
import { computed, ref, watch, type Ref } from 'vue'
import { authUser, currentUser, isAuthLoading, isPaired, partnerUser, partnership } from '~/composables/duo/state'
import { useConfirm } from '~/composables/useConfirm'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { locationExpiry, visibleLocation } from '~/utils/duoLocationWindow'

export type DuoLocationPermission = 'always' | 'whenInUse' | 'granted' | 'denied' | 'prompt' | 'unknown'

export interface DuoPosition {
  latitude: number
  longitude: number
  accuracy: number
  battery_percent?: number
  captured_at: number
  expires_at: number
  sessionVersion?: string
  address?: { street?: string; number?: string; city?: string; country?: string }
}

type LocationSharingMode = 'continuous' | 'hourly'
export type PartnerLocationRequestStatus = 'pending' | 'completed' | 'permission-denied' | 'services-disabled' | 'unavailable' | 'timeout'
export interface PartnerLocationRequest {
  requestId: string
  status: PartnerLocationRequestStatus
  expiresAt: number
}

interface LocationSession {
  enabled: boolean
  token?: string
  grantId?: string
  deviceSecret?: string
  sessionVersion?: string
  sessionExpiresAt?: number
  sharingMode?: LocationSharingMode
  initialFixExpiresAt?: number
}

export const nativeLocation = duoLocationNative as {
  start(options: { grantId: string; requestBackground: boolean; sessionExpiresAt: number; userId?: string; deviceSecret?: string; initialCredential?: string; initialExpiresAt?: number }): Promise<void>
  stop(): Promise<void>
  status(): Promise<{ active: boolean; backgroundLocation?: boolean; grantId?: string; revokeGrantId?: string; deviceSecret?: string; permission?: DuoLocationPermission }>
  locationPushToken(): Promise<{ token?: string | null; grantId?: string }>
  openSettings(): Promise<void>
  navigate(destination: Pick<DuoPosition, 'latitude' | 'longitude'>): Promise<void>
  setMapTouchExclusions(options: { zones: Array<{ left: number; top: number; right: number; bottom: number }> }): Promise<void>
}

export function syncAndroidMapTouchExclusions(zones: Array<{ left: number; top: number; right: number; bottom: number }>) {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
  void nativeLocation.setMapTouchExclusions({ zones }).catch(() => {})
}

const STORAGE_KEY = 'duonest_location_sharing_device'
const pendingKey = (key: string) => `duonest_location_stop:${key}`
const pendingStop = ref(false)
const mapVisible = ref(false)
const positionsVisible = ref(false)
const nextMapRequestAt = ref(0)
const mapRequestBusy = ref(false)
const mapRequestPending = ref(false)
const refreshAttempt = ref(0)
let sessionVersion: string | undefined
const ownShared = ref<DuoPosition | null>(null)
const partnerPosition = ref<DuoPosition | null>(null)
const sessionExpiresAt = ref<number>()
const sharingMode = ref<LocationSharingMode>()
const remoteSharing = ref<LocationSession>()
const localSharing = computed(() => Boolean(sessionExpiresAt.value && sessionExpiresAt.value > clock.value))
const localContinuousSharing = computed(() => localSharing.value && sharingMode.value === 'continuous')
const sharing = computed(() => localSharing.value || Boolean(remoteSharing.value?.sessionExpiresAt && remoteSharing.value.sessionExpiresAt > clock.value))
const updatingSharing = ref(false)
const firstFixDeadline = ref(0)
let firstFixTimer: ReturnType<typeof setTimeout> | undefined
const ownLocationLoaded = ref(false)
const partnerLocationReadFailed = ref(false)
const sharingError = ref('')
const partnerLocationRequestMessage = ref('')
const partnerLocationRequest = ref<PartnerLocationRequest | null>(null)
const permissionState = ref<DuoLocationPermission>('unknown')
const clock = ref(Date.now())
const deadlineLabel = computed(() => {
  const end = sessionExpiresAt.value ?? remoteSharing.value?.sessionExpiresAt
  const mode = sharingMode.value ?? remoteSharing.value?.sharingMode
  return sharing.value && end && mode !== 'continuous'
    ? new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' }).format(end) : ''
})
const isNative = () => Capacitor.isNativePlatform()
const nativePlatform = () => Capacitor.getPlatform()
const isAndroid = () => nativePlatform() === 'android'
export const backgroundLocationAvailable = ref(nativePlatform() === 'ios')
const canStartLocation = computed(() => isNative() && backgroundLocationAvailable.value)
export const androidBackgroundLocationDisclosure = 'DuoNest pobiera lokalizację w tle, również gdy nie korzystasz z aplikacji. Jeśli włączysz udostępnianie pozycji, osoba z Twojej pary może odświeżyć odczyt ręcznie, a mapa lub widżet mogą go odświeżać automatycznie. Odczyt może zawierać poziom baterii. Jeśli osobno włączysz historię podróży, DuoNest zapisze Twoje trasy. Druga osoba zobaczy je po udostępnieniu historii lub wybranej podróży. Obie funkcje możesz wyłączyć niezależnie.'

let readingStatus: ReturnType<typeof nativeLocation.status> | undefined
function readNativeLocationStatus() {
  readingStatus ??= nativeLocation.status().then(status => {
    if (isAndroid()) backgroundLocationAvailable.value = status.backgroundLocation === true
    return status
  }).finally(() => { readingStatus = undefined })
  return readingStatus
}

const isLocationStatusOn = computed(() => sharing.value &&
  (!localSharing.value || !backgroundLocationAvailable.value || permissionState.value === 'always'))

const isLocationAttentionNeeded = computed(() => permissionState.value === 'denied' ||
  (backgroundLocationAvailable.value && permissionState.value !== 'always'))

const locationStatusLabel = computed(() => {
  if (pendingStop.value && !sharing.value) return 'Oczekuje na usunięcie'
  if (!localSharing.value && sharing.value) return 'Z innego urządzenia'
  if (permissionState.value === 'denied') return 'Zablokowana'
  if (sharing.value) {
    if (awaitingFirstFix.value) return 'Ustalam pozycję…'
    if (!myPosition.value) return ownLocationLoaded.value || firstFixDeadline.value
      ? 'Brak aktualnego odczytu'
      : 'Sprawdzam pozycję…'
    if (!backgroundLocationAvailable.value) return 'Jednorazowy odczyt'
    return permissionState.value === 'always' ? 'Na żądanie' : 'Tylko w aplikacji'
  }
  if (permissionState.value === 'prompt') return 'Wymaga zgody'
  return 'Wyłączona'
})

const locationModeInfo = computed(() => {
  if (!isNative()) {
    return {
      title: 'Udostępnianie w przeglądarce',
      sub: 'Udostępnianie pozycji włączysz w aplikacji na iOS lub Androidzie.'
    }
  }
  if (!backgroundLocationAvailable.value) return {
    title: 'Udostępnianie lokalizacji',
    sub: 'Aby włączyć udostępnianie, zaktualizuj aplikację do wersji obsługującej lokalizację w tle.'
  }
  const perm = permissionState.value
  const backgroundLabel = nativePlatform() === 'ios' ? '„Zawsze”' : '„Zezwalaj cały czas”'
  if (perm === 'always') return {
    title: 'Lokalizacja na żądanie',
    sub: 'Telefon pobiera pozycję na prośbę drugiej osoby oraz automatycznie, gdy korzysta ona z mapy lub widżetu. Zgoda obowiązuje do wyłączenia.'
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
let nextConsentCheck = 0
watch(deviceKey, () => {
  remoteSharing.value = undefined
  nextConsentCheck = 0
}, { flush: 'sync' })
const expiryKey = (key: string) => `${STORAGE_KEY}:expires:${key}`
const modeKey = (key: string) => `${STORAGE_KEY}:mode:${key}`
const hasRememberedSharing = (mode?: LocationSharingMode) => import.meta.client && Boolean(deviceKey.value && localStorage.getItem(STORAGE_KEY) === deviceKey.value &&
  (!mode || localStorage.getItem(modeKey(deviceKey.value)) === mode) &&
  Number(localStorage.getItem(expiryKey(deviceKey.value))) > Date.now())
const myPosition = computed(() => activePair.value ? visibleLocation(ownShared.value, clock.value) : null)
const awaitingFirstFix = computed(() => sharing.value && clock.value < firstFixDeadline.value)
const canRetryFirstFix = computed(() => backgroundLocationAvailable.value && localSharing.value && !myPosition.value &&
  !awaitingFirstFix.value && (ownLocationLoaded.value || firstFixDeadline.value > 0) &&
  permissionState.value !== 'denied')
const theirPosition = computed(() => activePair.value ? visibleLocation(partnerPosition.value, clock.value) : null)
const nextLocationExpiry = computed(() => {
  const deadlines = [sessionExpiresAt.value, remoteSharing.value?.sessionExpiresAt, ownShared.value?.expires_at, partnerPosition.value?.expires_at]
    .filter((expiry): expiry is number => expiry !== undefined && expiry > clock.value)
  return deadlines.length ? Math.min(...deadlines) : undefined
})
const distance = computed(() => {
  const a = myPosition.value
  const b = theirPosition.value
  if (!a || !b || Math.min(a.captured_at, b.captured_at) <= clock.value - 15 * 60_000) return null
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLng = (b.longitude - a.longitude) * rad
  const chord = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2
  return 6_371_008.8 * 2 * Math.asin(Math.sqrt(Math.min(1, chord)))
})

let sequence = 0
let lastPushAttempt = 0
let registeredLocationPush = ''
async function syncLocationPush() {
  const pid = activePair.value?.pid
  if (nativePlatform() !== 'ios' || !localSharing.value || !pid) return
  const [{ token, grantId }, device] = await Promise.all([nativeLocation.locationPushToken(), readNativeLocationStatus()])
  if (token === undefined || !grantId || grantId !== device.grantId || pid !== activePair.value?.pid || !localSharing.value) return
  const key = `${grantId}:${token}`
  if (key === registeredLocationPush) return
  const result = await getFirebaseBridge().callApi<{ enabled: boolean }>('/api/location/session', {
    action: 'registerLocationPush', platform: 'ios', partnershipId: pid, grantId, locationPushToken: token, deviceSecret: device.deviceSecret
  })
  if (result.enabled) registeredLocationPush = key
}
let registeredPushToken: string | undefined
let pendingPushRegistration: { token: string; revision: number } | undefined

function registerLocationMessaging(revision: number) {
  if (!backgroundLocationAvailable.value || registeredPushToken || Date.now() - lastPushAttempt < 60_000) return
  lastPushAttempt = Date.now()
  void FirebaseMessaging.getToken().then(({ token }) => {
    if (token && revision === sequence && token !== registeredPushToken) void resumeSharing(token)
  }, () => {})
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

async function requestPartnerLocation(source: 'manual' | 'map') {
  const pid = activePair.value?.pid
  if (!pid) return { status: 'unavailable' } as const
  return getFirebaseBridge().callApi<{
    status: 'requested' | 'pending' | 'recent' | 'cooldown' | 'unavailable' | 'sharing-disabled'
    retryAt?: number; firstFix?: boolean; requestId?: string; expiresAt?: number
  }>(
    '/api/location/request', { partnershipId: pid, source }
  )
}

async function refreshSharingConsent() {
  const pair = activePair.value
  if ((!isNative() && !import.meta.dev) || !pair?.pid || updatingSharing.value || Date.now() < nextConsentCheck) return
  const revision = sequence
  nextConsentCheck = Date.now() + 15_000
  const result = await getFirebaseBridge().callApi<LocationSession>('/api/location/session', {
    action: 'status', platform: nativePlatform(), partnershipId: pair.pid
  })
  if (sequence !== revision || deviceKey.value !== `${pair.uid}:${pair.pid}`) return
  if (sessionVersion && (!result.enabled || result.sessionVersion !== sessionVersion)) await stopDuoLocation(false)
  remoteSharing.value = result.enabled ? result : undefined
}

async function refreshLocationStatus() {
  if (!import.meta.client) return
  if (isNative()) {
    const status = await readNativeLocationStatus().catch(() => null)
    if (!status) return
    if (status.permission) permissionState.value = status.permission
    if (status.permission === 'denied' && hasRememberedSharing()) {
      void stopDuoLocation(true).catch(() => {})
    }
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
  if (isAndroid()) {
    const key = deviceKey.value
    await readNativeLocationStatus()
    if (key !== deviceKey.value) return
    if (!backgroundLocationAvailable.value) return
    const { confirm } = useConfirm()
    const accepted = await confirm({
      title: 'Dostęp do lokalizacji w Androidzie',
      message: `${androidBackgroundLocationDisclosure} Aby udostępniać pozycję w tle, w ustawieniach DuoNest wybierz Uprawnienia → Lokalizacja → Zezwalaj cały czas.`,
      confirmText: 'Otwórz ustawienia',
      cancelText: 'Nie teraz',
      type: 'info'
    })
    if (!accepted || key !== deviceKey.value) return
  }
  await nativeLocation.openSettings()
}

async function stopLocal() {
  ++sequence
  sessionExpiresAt.value = undefined
  sharingMode.value = undefined
  sessionVersion = undefined
  clearFirstFix()
  lastPushAttempt = 0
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
  const uid = authUser.value?.id
  if (explicit && key && !sharing.value && remembered !== key && localStorage.getItem(pendingKey(key))) {
    await deliverLocationStop(key)
    return
  }
  const stoppedSequence = ++sequence
  let grantId = key && localStorage.getItem(`${STORAGE_KEY}:grant:${key}`)
  if (!grantId && isNative() && revoke && remembered === key) {
    const status = await nativeLocation.status().catch(() => null)
    grantId = status?.revokeGrantId || status?.grantId
  }
  if (stoppedSequence !== sequence || deviceKey.value !== key) return
  const version = sessionVersion ?? (key && localStorage.getItem(`${STORAGE_KEY}:version:${key}`)) ??
    (explicit ? remoteSharing.value?.sessionVersion ?? myPosition.value?.sessionVersion : undefined)
  const shouldRevoke = revoke && key && (explicit || remembered === key || (updatingSharing.value && grantId))
  if (shouldRevoke && (grantId || version)) {
    pendingStop.value = true
    localStorage.setItem(pendingKey(key), JSON.stringify(grantId ? { grantId, uid } : { sessionVersion: version, partnershipId: pid }))
  }
  localStorage.removeItem(STORAGE_KEY)
  for (const storageKey of new Set([key, remembered])) {
    if (!storageKey) continue
    localStorage.removeItem(`${STORAGE_KEY}:grant:${storageKey}`)
    localStorage.removeItem(`${STORAGE_KEY}:version:${storageKey}`)
    localStorage.removeItem(expiryKey(storageKey))
    localStorage.removeItem(modeKey(storageKey))
  }
  remoteSharing.value = undefined
  await stopLocal()
  if (shouldRevoke && key === deviceKey.value) {
    if (localStorage.getItem(pendingKey(key))) await deliverLocationStop(key)
  }
}

async function startSharing(action: 'start' | 'resume', newPushToken?: string, retryInitialFix = false) {
  const pid = activePair.value?.pid
  const key = deviceKey.value
  if (!isNative() || updatingSharing.value || !pid || !key || (action === 'start' && localContinuousSharing.value)) return
  const uid = authUser.value?.id
  const revision = ++sequence
  updatingSharing.value = true
  let issued = false
  let declined = false
  try {
    const platform = nativePlatform()
    const nativeStatus = await readNativeLocationStatus()
    if (revision !== sequence || key !== deviceKey.value) return
    if (!canStartLocation.value) throw new Error(locationModeInfo.value.sub)
    if (action === 'start') {
      const { confirm } = useConfirm()
      const message = platform === 'android' ? androidBackgroundLocationDisclosure
        : 'Osoba z Twojej pary może prosić o nowy odczyt również wtedy, gdy telefon jest zablokowany. Otwarta mapa odświeża pozycję automatycznie, a aktywny widżet może prosić o pomiar co około 15 minut. Odczyt może też zawierać poziom baterii. Możesz wyłączyć udostępnianie w dowolnym momencie.'
      if (!await confirm({
        title: 'Włączyć udostępnianie lokalizacji?',
        message,
        confirmText: 'Włącz udostępnianie',
        cancelText: 'Nie teraz',
        type: 'info'
      })) {
        declined = true
        return false
      }
    }
    if (revision !== sequence || key !== deviceKey.value) return
    sharingError.value = ''
    if (action === 'start' && nativeStatus.permission === 'denied') {
      throw new Error('Zezwól na lokalizację w ustawieniach telefonu.')
    }
    const nativeGrant = action === 'resume' ? nativeStatus : undefined
    const result = await getFirebaseBridge().callApi<LocationSession>('/api/location/session', {
      action, partnershipId: pid, platform, pushToken: newPushToken,
      grantId: nativeGrant?.grantId,
      deviceSecret: nativeGrant?.deviceSecret,
      deviceBound: true,
      ...(action === 'start' ? { sharingMode: 'continuous' } : {}),
      ...(retryInitialFix ? { retryInitialFix: true } : {})
    })
    if (revision !== sequence || key !== deviceKey.value) {
      if (result.enabled && action === 'start' && (result.grantId || result.sessionVersion)) {
        localStorage.setItem(pendingKey(key), JSON.stringify(result.grantId
          ? { uid, grantId: result.grantId } : { partnershipId: pid, sessionVersion: result.sessionVersion }))
        await deliverLocationStop(key)
      }
      return
    }
    if (!result.enabled) {
      await stopDuoLocation(false)
      return
    }
    issued = true
    sessionVersion = result.sessionVersion
    if (sessionVersion) localStorage.setItem(`${STORAGE_KEY}:version:${key}`, sessionVersion)
    if (result.grantId) localStorage.setItem(`${STORAGE_KEY}:grant:${key}`, result.grantId)
    const expiry = locationExpiry(result.sessionExpiresAt)
    if (!expiry || expiry <= Date.now()) throw new Error('Nie udało się potwierdzić czasu udostępniania.')
    if (!result.grantId || (action === 'start' && result.sharingMode !== 'continuous')) {
      throw new Error('Nie udało się uruchomić udostępniania lokalizacji na żądanie.')
    }
    await nativeLocation.start({
      grantId: result.grantId,
      sessionExpiresAt: expiry,
      userId: uid,
      deviceSecret: result.deviceSecret ?? nativeGrant?.deviceSecret,
      requestBackground: action === 'start',
      ...(result.token && result.initialFixExpiresAt
        ? { initialCredential: result.token, initialExpiresAt: result.initialFixExpiresAt } : {})
    })
    if (revision !== sequence || key !== deviceKey.value) {
      await nativeLocation.stop().catch(() => {})
      return
    }
    localStorage.setItem(STORAGE_KEY, key)
    localStorage.setItem(expiryKey(key), String(expiry))
    localStorage.setItem(modeKey(key), result.sharingMode ?? 'hourly')
    clock.value = Date.now()
    sessionExpiresAt.value = expiry
    sharingMode.value = result.sharingMode ?? 'hourly'
    if (result.initialFixExpiresAt || retryInitialFix) waitForFirstFix(sessionVersion)
    void syncLocationPush().catch(() => {})
    registeredPushToken = action === 'start' ? newPushToken : newPushToken ?? registeredPushToken
    registerLocationMessaging(revision)
  } catch (err) {
    if (revision === sequence) {
      if (action === 'start' && issued) await stopDuoLocation(true, true).catch(() => {})
      sharingError.value = translateAppError(err, 'Nie udało się włączyć udostępniania. Spróbuj ponownie.')
    }
  } finally {
    updatingSharing.value = false
    const pending = pendingPushRegistration
    pendingPushRegistration = undefined
    if (!declined) {
      void refreshLocationStatus()
      if (pending?.revision === revision && revision === sequence && key === deviceKey.value &&
          pending.token !== registeredPushToken) void resumeSharing(pending.token)
    }
  }
}

async function resumeSharing(newPushToken?: string) {
  if (updatingSharing.value) {
    if (newPushToken) pendingPushRegistration = { token: newPushToken, revision: sequence }
    return
  }
  const key = deviceKey.value
  const revision = sequence
  let androidStatus: Awaited<ReturnType<typeof readNativeLocationStatus>> | null = null
  if (isAndroid()) {
    androidStatus = await readNativeLocationStatus().catch(() => null)
    if (!androidStatus || revision !== sequence || key !== deviceKey.value || updatingSharing.value) return
    if (!backgroundLocationAvailable.value && key && localStorage.getItem(STORAGE_KEY) === key &&
        (localStorage.getItem(modeKey(key)) !== 'hourly' || localStorage.getItem(`${STORAGE_KEY}:grant:${key}`))) {
      await stopDuoLocation(true).catch(() => {})
      return
    }
  }
  if (!hasRememberedSharing()) {
    if (deviceKey.value && localStorage.getItem(STORAGE_KEY) === deviceKey.value) await stopDuoLocation(true).catch(() => {})
    return
  }
  if (!backgroundLocationAvailable.value) {
    sessionExpiresAt.value = Number(localStorage.getItem(expiryKey(deviceKey.value!)))
    sharingMode.value = 'hourly'
    sessionVersion = localStorage.getItem(`${STORAGE_KEY}:version:${deviceKey.value}`) ?? undefined
    return
  }
  if (localSharing.value && (!newPushToken || newPushToken === registeredPushToken)) {
    const revision = sequence
    const status = androidStatus ?? await readNativeLocationStatus().catch(() => null)
    if (revision !== sequence || !hasRememberedSharing()) return
    if (status?.permission) permissionState.value = status.permission
    if (status?.active) {
      registerLocationMessaging(revision)
      void syncLocationPush().catch(() => {})
      return
    }
  }
  return startSharing('resume', newPushToken)
}

export function observeDuoLocation(
  pair: typeof activePair.value, scope: Record<'own' | 'partner' | 'requests', Readonly<Ref<boolean>>>
) {
  ownShared.value = partnerPosition.value = null
  partnerLocationRequest.value = null
  ownLocationLoaded.value = false
  partnerLocationReadFailed.value = false
  if (!pair?.pid || !pair.own || !pair.partner) return
  const collection = `partnership_locations/${pair.pid}/location_fixes`
  const bridge = getFirebaseBridge()
  function listen(profileId: string, target: typeof ownShared) {
    let retry: ReturnType<typeof setTimeout> | undefined
    let unsubscribe: (() => void) | undefined
    let delay = 30_000
    let disconnected = false
    const connect = () => {
      clearTimeout(retry)
      retry = undefined
      unsubscribe?.()
      disconnected = false
      unsubscribe = bridge.observeDocument(collection, profileId, data => {
        const expires_at = locationExpiry(data?.expires_at)
        target.value = data && expires_at && expires_at > Date.now() ? { ...data, expires_at } : null
        delay = 30_000
        if (target === partnerPosition) partnerLocationReadFailed.value = false
        if (target === ownShared) {
          ownLocationLoaded.value = true
          if (data?.sessionVersion && data.sessionVersion === sessionVersion) clearFirstFix()
        }
        if (target === ownShared && data?.sessionVersion && sessionVersion && sessionVersion !== data.sessionVersion &&
            sharing.value && !updatingSharing.value) void stopDuoLocation(false)
      }, error => {
        disconnected = true
        target.value = null
        if (target === partnerPosition) partnerLocationReadFailed.value = error.code !== 'permission-denied'
        if (target === ownShared) ownLocationLoaded.value = true
        if (error.code !== 'permission-denied' && (target === partnerPosition || mapVisible.value)) {
          retry = setTimeout(connect, delay)
          delay = Math.min(delay * 2, 120_000)
        }
      })
    }
    connect()
    return {
      reconnect: () => { if (disconnected) connect() },
      stop: () => { clearTimeout(retry); unsubscribe?.() }
    }
  }
  const fixListeners = new Set<ReturnType<typeof listen>>()
  function followFix(active: Readonly<Ref<boolean>>, profileId: string, target: typeof ownShared) {
    return watch(active, (enabled, _, onCleanup) => {
      target.value = null
      if (target === ownShared) ownLocationLoaded.value = false
      else partnerLocationReadFailed.value = false
      if (!enabled) return
      const listener = listen(profileId, target)
      fixListeners.add(listener)
      onCleanup(() => {
        fixListeners.delete(listener)
        listener.stop()
      })
    }, { immediate: true })
  }
  const stopOwn = followFix(scope.own, pair.own, ownShared)
  const stopPartner = followFix(scope.partner, pair.partner, partnerPosition)
  let stopRequest: (() => void) | undefined
  let requestDisconnected = true
  const connectRequest = () => {
    if (!scope.requests.value || !requestDisconnected) return
    requestDisconnected = false
    stopRequest?.()
    stopRequest = bridge.observeDocument(`partnership_locations/${pair.pid}/location_requests`, pair.partner!, data => {
      partnerLocationRequest.value = data && typeof data.requestId === 'string' && typeof data.expiresAt === 'number' ? data as PartnerLocationRequest : null
    }, () => {
      requestDisconnected = true
      partnerLocationRequest.value = null
    })
  }
  const stopRequests = watch(scope.requests, (enabled, _, onCleanup) => {
    if (!enabled) return
    connectRequest()
    onCleanup(() => {
      stopRequest?.()
      requestDisconnected = true
      partnerLocationRequest.value = null
    })
  }, { immediate: true })
  const reconnect = () => {
    for (const listener of fixListeners) listener.reconnect()
    connectRequest()
  }
  let revision: number | undefined
  const stopRevision = bridge.observeDocument('partnership_locations', pair.pid, data => {
    if (data?.initial_fix_revision === revision) return
    revision = data?.initial_fix_revision
    reconnect()
  })
  window.addEventListener('online', reconnect)
  const stopManualRetry = watch(refreshAttempt, reconnect)
  return () => {
    stopManualRetry()
    window.removeEventListener('online', reconnect)
    stopRevision()
    stopRequests()
    stopOwn()
    stopPartner()
  }
}

export function useDuoLocation() {
  return {
    mapVisible, positionsVisible, nextMapRequestAt, mapRequestBusy, mapRequestPending, refreshAttempt, pendingStop, canStartLocation,
    sessionExpiresAt, deadlineLabel, nextLocationExpiry, localSharing, localContinuousSharing, refreshSharingConsent,
    activePair, deviceKey, clock, myPosition, theirPosition, distance, sharing, updatingSharing, sharingError, awaitingFirstFix, canRetryFirstFix,
    permissionState,
    backgroundLocationAvailable,
    isLocationStatusOn, isLocationAttentionNeeded, locationStatusLabel, locationModeInfo, locationSettingsButtonLabel,
    refreshLocationStatus, hasRememberedSharing, requestPartnerLocation, partnerLocationRequest, partnerLocationRequestMessage, partnerLocationReadFailed,
    openLocationSettings,
    startSharing: () => startSharing('start'),
    retryFirstFix: () => canRetryFirstFix.value && startSharing('resume', undefined, true),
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
