import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { computed, shallowRef, watch } from 'vue'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import type { DuoPosition } from '~/composables/useDuoLocation'
import { readSharedFix, sharedFixLifetime } from '~/utils/duoSharedLocation'
import { isLocationPlace, maxSavedLocationPlaces, type LocationPlace } from '../shared/locationPlaces'

export type SharedLocationKind = 'fix' | 'trip'
interface LocationPair { pid: string; uid: string }
interface Scope extends LocationPair { senderUid: string; recipientUid: string }
interface Envelope { keyId: string; nonce: string; ciphertext: string }
type NativeShareKind = SharedLocationKind | 'recovery'
interface Grant { keyId: string; shareFix: boolean; shareHistory: boolean; autoHistory?: boolean; accepted: boolean }

export interface LocationSharingStatus {
  available: boolean
  e2eeOnly: boolean
  partnershipId?: string
  peerUid?: string
  incoming: Grant | null
  outgoing: Grant | null
  fixRequestedAt?: number
  requestedFixAt?: number
  recoveryPending?: boolean
}

export interface SharedLocationItem {
  kind: SharedLocationKind
  id: string
  receivedAt: number
  expiresAt: number
  envelope: Envelope
}

const sharingNative = duoLocationNative as {
  createSharingKey(scope: Scope): Promise<{ keyId: string; transferCode: string }>
  importSharingKey(options: Scope & { keyId: string; transferCode: string }): Promise<void>
  removeSharingKeys(pair: LocationPair): Promise<void>
  removeSharingKey(options: Scope & { keyId: string }): Promise<void>
  sealSharing(options: Scope & { kind: SharedLocationKind; id: string; keyId: string; payload: string }): Promise<Envelope>
  openSharing(options: Scope & { kind: NativeShareKind; id: string; envelope: Envelope }): Promise<{ payload: string }>
  prepareHistoryRecovery(options: Scope & { id: string; keyId: string }): Promise<{ code: string; envelope: Envelope }>
  restoreHistoryRecovery(options: LocationPair & { code: string; id: string; envelope: Envelope }): Promise<void>
  hasHistoryKey(options: { uid: string }): Promise<{ available: boolean }>
  newRecoveryRequest(): Promise<{ secret: string; proof: string }>
  captureSharingFix(): Promise<{ latitude: number; longitude: number; accuracy: number; capturedAt: number }>
  readSavedLocationPlaces(options: { uid: string }): Promise<{ payload: string }>
  writeSavedLocationPlaces(options: { uid: string; payload: string }): Promise<void>
}

const api = <T>(body: Record<string, unknown>) => getFirebaseBridge().callApi<T>('/api/location/sharing', body)
const ownReading = shallowRef<{ pair: LocationPair; point: DuoPosition }>()
const isNative = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('DuoLocation')
const pairMatches = (a: LocationPair, b: LocationPair | null) => a.pid === b?.pid && a.uid === b.uid
const confirmedMode = shallowRef<{ pair: LocationPair; e2eeOnly: boolean }>()
const modeRequests = new Map<string, Promise<LocationSharingStatus>>()

export function legacyLocationConfirmed(pair: LocationPair | null) {
  const mode = confirmedMode.value
  return Boolean(mode && pairMatches(mode.pair, pair) && mode.e2eeOnly === false)
}

interface RecoveryApproval { id: string; backupId: string; envelope: Envelope }
interface RecoveryStatus { configured: boolean; canConfigure: boolean; incoming: RecoveryApproval | null }

export async function locationRecoveryStatus(pair: LocationPair) {
  assertAccount(pair)
  return api<RecoveryStatus>({ action: 'recoveryStatus' })
}

export async function locationHistoryKeyAvailable(uid: string) {
  assertAccount({ uid })
  return (await sharingNative.hasHistoryKey({ uid })).available
}

export async function prepareRecovery(pair: LocationPair) {
  const status = await locationSharingStatus(pair)
  const scope = direction(pair, status, true)
  if (!status.outgoing?.accepted) throw new Error('location_recovery_unavailable')
  const id = crypto.randomUUID()
  return { id, ...await sharingNative.prepareHistoryRecovery({ ...scope, id, keyId: status.outgoing.keyId }) }
}

export async function saveRecovery(pair: LocationPair, draft: { id: string; envelope: Envelope }) {
  assertAccount(pair)
  await api({ action: 'recoverySetup', id: draft.id, envelope: draft.envelope })
}

export async function requestRecovery(pair: LocationPair) {
  assertAccount(pair)
  const id = crypto.randomUUID()
  const { secret, proof } = await sharingNative.newRecoveryRequest()
  assertAccount(pair)
  await api({ action: 'recoveryRequest', id, proof })
  return { id, secret }
}

export async function approveRecovery(pair: LocationPair, request: RecoveryApproval) {
  const status = await locationSharingStatus(pair)
  const scope = direction(pair, status, false)
  const { payload } = await sharingNative.openSharing({
    ...scope, kind: 'recovery', id: request.backupId, envelope: request.envelope
  })
  assertAccount(pair)
  await api({ action: 'recoveryApprove', id: request.id, backupId: request.backupId, envelope: JSON.parse(payload) })
}

export async function restoreRecovery(pair: LocationPair, request: { id: string; secret: string }, code: string) {
  assertAccount(pair)
  const { backupId, envelope } = await api<{ backupId: string; envelope: Envelope | null }>({
    action: 'recoveryCollect', ...request
  })
  if (!envelope) return false
  assertAccount(pair)
  await sharingNative.restoreHistoryRecovery({ ...pair, id: backupId, envelope, code })
  if (getFirebaseBridge().auth.currentUser?.uid === pair.uid) {
    await api({ action: 'recoveryFinish', ...request }).catch(() => undefined)
  }
  return true
}

function assertAccount(pair: Pick<LocationPair, 'uid'>) {
  if (getFirebaseBridge().auth.currentUser?.uid !== pair.uid) throw new Error('location_pair_changed')
}

function direction(pair: LocationPair, status: LocationSharingStatus, outgoing: boolean): Scope {
  assertAccount(pair)
  if (!isNative() || !status.available || status.partnershipId !== pair.pid || !status.peerUid) {
    throw new Error('location_sharing_unavailable')
  }
  return { ...pair, senderUid: outgoing ? pair.uid : status.peerUid, recipientUid: outgoing ? status.peerUid : pair.uid }
}

export async function locationSharingStatus(pair: LocationPair) {
  assertAccount(pair)
  const key = `${pair.uid}:${pair.pid}`
  const existing = modeRequests.get(key)
  if (existing) return existing
  const request = api<LocationSharingStatus>({ action: 'status' }).then(status => {
    assertAccount(pair)
    if (typeof status.e2eeOnly !== 'boolean' || (status.partnershipId && status.partnershipId !== pair.pid)) {
      throw new Error('location_mode_unavailable')
    }
    confirmedMode.value = { pair, e2eeOnly: status.e2eeOnly }
    return status
  }).catch(error => {
    if (confirmedMode.value && pairMatches(confirmedMode.value.pair, pair)) confirmedMode.value = undefined
    throw error
  }).finally(() => modeRequests.delete(key))
  modeRequests.set(key, request)
  return request
}

export async function offerLocationSharing(pair: LocationPair, permissions: { shareFix: boolean; shareHistory: boolean; autoHistory: boolean; recoveryOnly?: boolean }) {
  const previous = await locationSharingStatus(pair)
  const scope = direction(pair, previous, true)
  const key = await sharingNative.createSharingKey(scope)
  assertAccount(pair)
  const status = await api<LocationSharingStatus>({ action: 'offer', keyId: key.keyId, ...permissions })
  assertAccount(pair)
  if (previous.outgoing && previous.outgoing.keyId !== status.outgoing?.keyId) {
    void sharingNative.removeSharingKey({ ...scope, keyId: previous.outgoing.keyId }).catch(() => {})
    clearSharedLocation(pair)
  }
  return { status, transferCode: key.transferCode }
}

export async function automaticTripShare(pair: LocationPair) {
  const status = await locationSharingStatus(pair)
  const grant = status.outgoing
  if (!status.available || !status.peerUid || !grant?.accepted || !grant.shareHistory || !grant.autoHistory) return undefined
  return { pid: pair.pid, senderUid: pair.uid, recipientUid: status.peerUid, keyId: grant.keyId }
}

export async function acceptLocationSharing(pair: LocationPair, transferCode: string) {
  const status = await locationSharingStatus(pair)
  const scope = direction(pair, status, false)
  const keyId = status.incoming?.keyId
  if (!keyId || !/^[\w-]{43}$/.test(transferCode)) throw new Error('location_invalid_code')
  await sharingNative.importSharingKey({ ...scope, keyId, transferCode })
  assertAccount(pair)
  return api<LocationSharingStatus>({ action: 'accept', keyId })
}

export async function revokeLocationSharing(pair: LocationPair, flow: 'incoming' | 'outgoing', keyId?: string, peerUid?: string) {
  assertAccount(pair)
  if (flow === 'outgoing') clearSharedLocation(pair)
  if (isNative() && keyId && peerUid) {
    void sharingNative.removeSharingKey({
      ...pair, keyId, senderUid: flow === 'outgoing' ? pair.uid : peerUid, recipientUid: flow === 'outgoing' ? peerUid : pair.uid
    }).catch(() => {})
  }
  const status = await api<LocationSharingStatus>({ action: 'revoke', direction: flow, keyId })
  return status
}

export async function unpublishSharedTrip(pair: LocationPair, id: string) {
  assertAccount(pair)
  await api({ action: 'unpublish', kind: 'trip', id })
}

function clearSharedLocation(pair?: LocationPair) {
  if (!pair || (ownReading.value && pairMatches(ownReading.value.pair, pair))) ownReading.value = undefined
}

export function removeLocationSharingKeys(pair: LocationPair) {
  clearSharedLocation(pair)
  return isNative() ? sharingNative.removeSharingKeys(pair) : Promise.resolve()
}

async function publish(pair: LocationPair, status: LocationSharingStatus, kind: SharedLocationKind, id: string, value: unknown) {
  const scope = direction(pair, status, true)
  const grant = status.outgoing
  if (!grant?.accepted || !(kind === 'fix' ? grant.shareFix : grant.shareHistory)) throw new Error('location_sharing_unavailable')
  const envelope = await sharingNative.sealSharing({ ...scope, kind, id, keyId: grant.keyId, payload: JSON.stringify(value) })
  assertAccount(pair)
  await api({ action: 'publish', kind, id, envelope })
}

export async function publishSharedFix(pair: LocationPair) {
  const status = await locationSharingStatus(pair)
  direction(pair, status, true)
  if (!status.outgoing?.accepted || !status.outgoing.shareFix) throw new Error('location_sharing_unavailable')
  const point = await capturePrivateLocation(pair.uid)
  const reading = { latitude: point.latitude, longitude: point.longitude, accuracy: point.accuracy, capturedAt: point.captured_at }
  await publish(pair, status, 'fix', crypto.randomUUID(), reading)
  assertAccount(pair)
  ownReading.value = { pair, point }
  return point
}

export async function capturePrivateLocation(uid: string) {
  assertAccount({ uid })
  const reading = await sharingNative.captureSharingFix()
  assertAccount({ uid })
  const now = Date.now()
  const point = readSharedFix(reading, reading.capturedAt + sharedFixLifetime, now)
  if (!point || now - reading.capturedAt > 60_000) throw new Error('location_stale_fix')
  return point
}

export async function readPrivateLocationPlaces(uid: string): Promise<LocationPlace[]> {
  assertAccount({ uid })
  const { payload } = await sharingNative.readSavedLocationPlaces({ uid })
  assertAccount({ uid })
  const places: unknown = JSON.parse(payload)
  if (!Array.isArray(places) || places.length > maxSavedLocationPlaces || !places.every(isLocationPlace)) {
    throw new Error('location_places_invalid')
  }
  return places
}

export async function writePrivateLocationPlaces(uid: string, places: LocationPlace[]) {
  assertAccount({ uid })
  if (places.length > maxSavedLocationPlaces || !places.every(isLocationPlace)) throw new Error('location_places_invalid')
  await sharingNative.writeSavedLocationPlaces({ uid, payload: JSON.stringify(places) })
  assertAccount({ uid })
}

export async function publishSharedTrip(pair: LocationPair, trip: { tripId: string; points: unknown[] }) {
  const status = await locationSharingStatus(pair)
  await publish(pair, status, 'trip', trip.tripId, { version: 1, tripId: trip.tripId, points: trip.points })
}

export async function openLocationShare(pair: LocationPair, status: LocationSharingStatus, item: SharedLocationItem) {
  const scope = direction(pair, status, false)
  const grant = status.incoming
  if (!grant?.accepted || grant.keyId !== item.envelope.keyId || !Number.isSafeInteger(item.expiresAt) || item.expiresAt <= Date.now()) {
    throw new Error('location_sharing_unavailable')
  }
  const { payload } = await sharingNative.openSharing({ ...scope, kind: item.kind, id: item.id, envelope: item.envelope })
  assertAccount(pair)
  return payload
}

export async function listSharedTrips(pair: LocationPair, cursor?: string) {
  assertAccount(pair)
  const result = await api<{ items: SharedLocationItem[]; nextCursor: string | null }>({ action: 'list', kind: 'trip', cursor })
  assertAccount(pair)
  return result
}

export async function readSharedTrip(pair: LocationPair, id: string) {
  const status = await locationSharingStatus(pair)
  const { item } = await api<{ item: SharedLocationItem | null }>({ action: 'read', kind: 'trip', id })
  if (!item || item.kind !== 'trip' || item.id !== id) throw new Error('location_sharing_unavailable')
  return openLocationShare(pair, status, item)
}

export function useDuoLocationSharing(options: {
  pair: () => LocationPair | null
  foreground: () => boolean
  mapOpen: () => boolean
}) {
  const status = shallowRef<LocationSharingStatus>()
  const statusError = shallowRef(false)
  const partnerFix = shallowRef<DuoPosition>()
  const clock = shallowRef(Date.now())
  const ageClock = computed(() => Math.floor(clock.value / 60_000) * 60_000)
  const isActive = shallowRef(false)
  const ownFix = computed(() => {
    const stored = ownReading.value
    return status.value?.outgoing?.accepted && status.value.outgoing.shareFix && stored && pairMatches(stored.pair, options.pair()) &&
      stored.point.expires_at > clock.value ? stored.point : undefined
  })
  let generation = 0
  let refreshing = false
  let appListener: { remove(): Promise<void> } | undefined
  let disposed = false
  const updateVisibility = () => { isActive.value = !document.hidden }

  async function refresh() {
    const pair = options.pair()
    if (!pair || !options.foreground() || !isActive.value || refreshing) return
    const request = generation
    refreshing = true
    try {
      const current = await locationSharingStatus(pair)
      if (request !== generation || !pairMatches(pair, options.pair())) return
      status.value = current
      statusError.value = false
      if (!current.available || !current.incoming?.accepted || !current.incoming.shareFix || !isNative()) {
        partnerFix.value = undefined
        return
      }
      const { item } = await api<{ item: SharedLocationItem | null }>({ action: 'read', kind: 'fix' })
      if (request !== generation || !pairMatches(pair, options.pair())) return
      const point = item?.kind === 'fix' ?
        readSharedFix(JSON.parse(await openLocationShare(pair, current, item)), item.expiresAt, Date.now()) : null
      if (request === generation && pairMatches(pair, options.pair())) partnerFix.value = point ?? undefined
    } catch {
      if (request === generation) {
        partnerFix.value = undefined
        statusError.value = true
      }
    } finally {
      refreshing = false
      if (request !== generation && isActive.value && options.foreground()) void refresh()
    }
  }

  async function requestFix() {
    const pair = options.pair()
    if (!pair) throw new Error('location_pair_changed')
    assertAccount(pair)
    const request = generation
    const next = await api<LocationSharingStatus>({ action: 'requestFix' })
    if (request === generation && pairMatches(pair, options.pair()) && next.partnershipId === pair.pid) {
      generation++
      status.value = next
      statusError.value = false
    }
  }

  watch(() => {
    const pair = options.pair()
    return isActive.value && options.foreground() && pair ? `${pair.uid}:${pair.pid}` : ''
  }, (key, previous, onCleanup) => {
    generation++
    partnerFix.value = undefined
    if (previous && key !== previous) clearSharedLocation()
    if (key !== previous) status.value = undefined
    if (key !== previous) statusError.value = false
    if (!key) return
    void refresh()
    const expire = () => {
      clock.value = Date.now()
      if (partnerFix.value && partnerFix.value.expires_at <= clock.value) partnerFix.value = undefined
    }
    expire()
    const expiration = setInterval(expire, 5_000)
    onCleanup(() => clearInterval(expiration))
  }, { immediate: true })
  watch([isActive, options.foreground, options.mapOpen], ([active, foreground], _, onCleanup) => {
    if (!active || !foreground) return
    void refresh()
    const interval = setInterval(() => void refresh(), options.mapOpen() ? 20_000 : 60_000)
    onCleanup(() => clearInterval(interval))
  }, { immediate: true })

  if (isNative()) {
    let receivedAppState = false
    void App.addListener('appStateChange', state => {
      receivedAppState = true
      isActive.value = state.isActive
    }).then(async listener => {
      if (disposed) return listener.remove()
      appListener = listener
      const state = await App.getState()
      if (!disposed && !receivedAppState) isActive.value = state.isActive
    }).catch(() => {})
  } else if (import.meta.client) {
    updateVisibility()
    document.addEventListener('visibilitychange', updateVisibility)
  }
  onScopeDispose(() => {
    disposed = true
    generation++
    void appListener?.remove()
    if (import.meta.client) document.removeEventListener('visibilitychange', updateVisibility)
    clearSharedLocation()
  })

  return { status, statusError, partnerFix, ownFix, ageClock, refresh, requestFix }
}
