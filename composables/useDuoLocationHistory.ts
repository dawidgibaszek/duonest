import { Capacitor } from '@capacitor/core'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { NATIVE_API_ORIGIN } from '~/utils/duoApiClient'
import { automaticTripShare, locationHistoryKeyAvailable, locationRecoveryStatus } from '~/composables/useDuoLocationSharing'
import { partnership } from '~/composables/duo/state'

export type HistoryProfile = 'economy' | 'balanced' | 'precise'
export type HistoryActivity = 'stationary' | 'walking' | 'running' | 'cycling' | 'vehicle' | 'unknown'
export type HistoryPoint = [number, number, number, number, HistoryActivity, number]
export type HistoryCoordinate = [number, number]

export interface LocationHistoryStatus {
  available: boolean
  recording: boolean
  shareHistory: boolean
  shareSpeed: boolean
  hasHistory?: boolean
  retentionDays: 7 | 30 | 90
  expiresAt: number
}

export interface LocationTripSummary {
  tripId: string
  startedAt: number
  endedAt: number
  distanceMeters: number
  movingSeconds?: number
  stoppedSeconds?: number
  gapSeconds?: number
  averageSpeedMps?: number
  movingSpeedMps?: number
  maxSpeedMps?: number
  activity: HistoryActivity
}

export interface LocationTrip extends LocationTripSummary {
  speedVisible?: boolean
  geometry?: HistoryCoordinate[][]
  points: HistoryPoint[]
  gaps: Array<{ startedAt: number; endedAt: number }>
  stops: Array<{ startedAt: number; endedAt: number; lat: number; lng: number }>
  segments: Array<{ activity: HistoryActivity; startedAt: number; endedAt: number; distanceMeters: number; startIndex: number; endIndex: number }>
  timeline: Array<{ speedMps: number | null; distanceMeters: number }>
}

export interface LocationHistoryKey {
  ownerKeyId: string
}

export interface EncryptedLocationTrip {
  tripId: string
  owner: { keyId: string; nonce: string; ciphertext: string }
  receivedAt: number
}

export interface NativeHistoryStatus {
  active: boolean
  uid?: string
  expiresAt?: number
  suspended?: boolean
  state?: 'disabled' | 'storageUnavailable' | 'lowPower' | 'recording' | 'possibleMovement' | 'stationary'
}

const historyNative = duoLocationNative as {
  startHistory(options: LocationHistoryKey & { uid: string; token: string; endpoint: string; expiresAt: number; profile: HistoryProfile;
    tripSharing?: Awaited<ReturnType<typeof automaticTripShare>> }): Promise<void>
  resumeHistory(options: { uid: string; expiresAt: number }): Promise<void>
  stopHistory(options?: { expectedExpiresAt?: number }): Promise<void>
  historyStatus(): Promise<NativeHistoryStatus>
  historyKey(options: { uid: string; create: boolean }): Promise<LocationHistoryKey>
  openHistoryTrip(options: { uid: string; tripId: string; owner: EncryptedLocationTrip['owner'] }): Promise<{ payload: string }>
}

export const isNativeHistory = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('DuoLocation')
export const nativeHistoryStatus = () => historyNative.historyStatus()
export const nativeHistoryKey = (uid: string, create = false) => historyNative.historyKey({ uid, create })
export const openNativeHistoryTrip = (uid: string, trip: EncryptedLocationTrip) =>
  historyNative.openHistoryTrip({ uid, tripId: trip.tripId, owner: trip.owner })
export const locationHistoryApi = <T>(body: object) =>
  getFirebaseBridge().callApi<T>('/api/location/history', body)

export async function resumeLocationHistory(expiresAt: number) {
  const auth = getFirebaseBridge().auth
  const uid = auth.currentUser?.uid
  if (!uid || Capacitor.getPlatform() !== 'android') throw new Error('history_native_required')
  const status = await locationHistoryApi<LocationHistoryStatus>({ action: 'status' })
  if (!status.recording || status.expiresAt !== expiresAt || auth.currentUser?.uid !== uid) {
    throw new Error('history_session_changed')
  }
  await historyNative.resumeHistory({ uid, expiresAt })
  if (auth.currentUser?.uid !== uid) {
    await stopLocationHistory({ expectedExpiresAt: expiresAt })
    throw new Error('history_account_changed')
  }
  return status
}

export async function stopLocationHistory({ revoke = false, expectedExpiresAt }: { revoke?: boolean; expectedExpiresAt?: number } = {}) {
  // The native implementation also sends a scoped revocation when available.
  const nativeStop = isNativeHistory() ? historyNative.stopHistory({ expectedExpiresAt }) : Promise.resolve()
  const accountStop = revoke && getFirebaseBridge().auth?.currentUser
    ? locationHistoryApi<LocationHistoryStatus>({ action: 'stop' })
    : Promise.resolve(undefined)
  const [nativeResult, accountResult] = await Promise.allSettled([nativeStop, accountStop])
  if (accountResult.status === 'rejected') throw accountResult.reason
  if (nativeResult.status === 'rejected') throw nativeResult.reason
  return accountResult.value
}

export async function startLocationHistory(profile: HistoryProfile) {
  const auth = getFirebaseBridge().auth
  const uid = auth.currentUser?.uid
  if (!uid || !isNativeHistory()) throw new Error('history_native_required')
  const pid = partnership.value?.id
  if (pid && !await locationHistoryKeyAvailable(uid)) {
    const recovery = await locationRecoveryStatus({ pid, uid })
    if (recovery.configured) throw new Error('history_restore_required')
  }
  const tripSharing = pid ? await automaticTripShare({ uid, pid }).catch(() => undefined) : undefined
  const key = await nativeHistoryKey(uid, true)
  if (auth.currentUser?.uid !== uid) throw new Error('history_account_changed')
  const credential = await locationHistoryApi<LocationHistoryStatus & { token: string }>({ action: 'start', ownerKeyId: key.ownerKeyId })
  if (auth.currentUser?.uid !== uid) throw new Error('history_account_changed')
  try {
    await historyNative.startHistory({
      uid,
      token: credential.token,
      expiresAt: credential.expiresAt,
      profile,
      tripSharing,
      ...key,
      endpoint: NATIVE_API_ORIGIN + '/api/location/history/upload'
    })
    if (auth.currentUser?.uid !== uid) {
      await stopLocationHistory()
      throw new Error('history_account_changed')
    }
    return credential
  } catch (error) {
    if (auth.currentUser?.uid === uid) await stopLocationHistory({ revoke: true }).catch(() => {})
    throw error
  }
}
