import { Capacitor } from '@capacitor/core'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { backgroundLocationAvailable } from '~/composables/useDuoLocation'
import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { NATIVE_API_ORIGIN } from '~/utils/duoApiClient'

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
  hasLegacyHistory?: boolean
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

export interface StoredLocationTrip {
  tripId: string
  receivedAt: number
  payload: unknown
  shared?: boolean
}

export interface NativeHistoryStatus {
  active: boolean
  uid?: string
  expiresAt?: number
  suspended?: boolean
  state?: 'disabled' | 'storageUnavailable' | 'lowPower' | 'recording' | 'possibleMovement' | 'stationary'
}

const historyNative = duoLocationNative as {
  startHistory(options: { uid: string; token: string; endpoint: string; expiresAt: number; profile: HistoryProfile }): Promise<void>
  resumeHistory(options: { uid: string; expiresAt: number }): Promise<void>
  stopHistory(options?: { expectedExpiresAt?: number }): Promise<void>
  historyStatus(): Promise<NativeHistoryStatus>
}

export const isNativeHistory = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('DuoLocation')
export const nativeHistoryStatus = () => historyNative.historyStatus()
export const locationHistoryApi = <T>(body: object) =>
  getFirebaseBridge().callApi<T>('/api/location/history', body)

let starting = false
let recordingRevision = 0

export async function resumeLocationHistory(expiresAt: number) {
  const auth = getFirebaseBridge().auth
  const uid = auth.currentUser?.uid
  if (!uid || Capacitor.getPlatform() !== 'android' || !backgroundLocationAvailable.value) throw new Error('history_native_required')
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
  if (expectedExpiresAt === undefined) recordingRevision++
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
  if (!uid || !isNativeHistory() || !backgroundLocationAvailable.value) throw new Error('history_native_required')
  if (starting) throw new Error('history_start_pending')
  starting = true
  const revision = recordingRevision
  let credential: (LocationHistoryStatus & { token: string }) | undefined
  try {
    credential = await locationHistoryApi<LocationHistoryStatus & { token: string }>({ action: 'start' })
    if (auth.currentUser?.uid !== uid || revision !== recordingRevision) throw new Error('history_session_changed')
    await historyNative.startHistory({
      uid,
      token: credential.token,
      expiresAt: credential.expiresAt,
      profile,
      endpoint: NATIVE_API_ORIGIN + '/api/location/history/upload'
    })
    if (auth.currentUser?.uid !== uid || revision !== recordingRevision) throw new Error('history_session_changed')
    return credential
  } catch (error) {
    if (credential) {
      await Promise.allSettled([
        stopLocationHistory({ expectedExpiresAt: credential.expiresAt }),
        fetch('/api/location/history/revoke', {
          method: 'POST', headers: { Authorization: `Bearer ${uid}:${credential.token}` },
          redirect: 'error', signal: AbortSignal.timeout(10_000)
        })
      ])
    }
    throw error
  } finally {
    starting = false
  }
}
