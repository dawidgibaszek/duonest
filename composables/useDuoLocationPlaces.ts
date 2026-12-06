import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { isLocationPlace, maxSavedLocationPlaces, type LocationPlace } from '../shared/locationPlaces'
import { readSharedFix, sharedFixLifetime } from '~/utils/duoSharedLocation'

const placesNative = duoLocationNative as {
  captureSharingFix(): Promise<{ latitude: number; longitude: number; accuracy: number; capturedAt: number }>
  readSavedLocationPlaces(options: { uid: string }): Promise<{ payload: string }>
  writeSavedLocationPlaces(options: { uid: string; payload: string }): Promise<void>
}

function assertAccount(uid: string) {
  if (getFirebaseBridge().auth.currentUser?.uid !== uid) throw new Error('location_account_changed')
}

export async function captureLocation(uid: string) {
  assertAccount(uid)
  const reading = await placesNative.captureSharingFix()
  assertAccount(uid)
  const now = Date.now()
  const point = readSharedFix(reading, reading.capturedAt + sharedFixLifetime, now)
  if (!point || now - reading.capturedAt > 60_000) throw new Error('location_stale_fix')
  return point
}

export async function readLocationPlaces(uid: string): Promise<LocationPlace[]> {
  assertAccount(uid)
  const { payload } = await placesNative.readSavedLocationPlaces({ uid })
  assertAccount(uid)
  const places: unknown = JSON.parse(payload)
  if (!Array.isArray(places) || places.length > maxSavedLocationPlaces || !places.every(isLocationPlace)) {
    throw new Error('location_places_invalid')
  }
  return places
}

export async function writeLocationPlaces(uid: string, places: LocationPlace[]) {
  assertAccount(uid)
  if (places.length > maxSavedLocationPlaces || !places.every(isLocationPlace)) throw new Error('location_places_invalid')
  await placesNative.writeSavedLocationPlaces({ uid, payload: JSON.stringify(places) })
  assertAccount(uid)
}
