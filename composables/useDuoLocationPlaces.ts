import { getFirebaseBridge } from '~/composables/useFirebaseBridge'
import { duoLocationNative } from '~/utils/duoLocationNative'
import { isLocationPlace, maxLocationPlaceAddressLength, maxSavedLocationPlaces, type LocationPlace } from '../shared/locationPlaces'
import { readSharedFix, sharedFixLifetime } from '~/utils/duoSharedLocation'

export type LocationAddressMatch = Pick<LocationPlace, 'latitude' | 'longitude'> & { label: string }
export const maxLocationAddressQueryLength = 180

const placesNative = duoLocationNative as {
  captureSharingFix(): Promise<{ latitude: number; longitude: number; accuracy: number; capturedAt: number }>
  searchLocationAddresses(options: { query: string }): Promise<{ matches: unknown[] }>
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

export async function searchLocationAddresses(uid: string, value: string): Promise<LocationAddressMatch[]> {
  assertAccount(uid)
  const query = value.trim()
  if (query.length < 3 || query.length > maxLocationAddressQueryLength) throw new Error('location_address_query_invalid')
  const response = await placesNative.searchLocationAddresses({ query })
  assertAccount(uid)
  if (!Array.isArray(response?.matches)) throw new Error('location_address_results_invalid')
  const matches: LocationAddressMatch[] = []
  for (const result of response.matches.slice(0, 5)) {
    if (!result || typeof result !== 'object') continue
    const { label, latitude, longitude } = result as Partial<LocationAddressMatch>
    if (typeof label !== 'string' || typeof latitude !== 'number' || typeof longitude !== 'number' ||
      !Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) continue
    const address = label.trim().replace(/\s+/g, ' ').slice(0, maxLocationPlaceAddressLength).trimEnd()
    if (address && !matches.some(match => match.label === address && match.latitude === latitude && match.longitude === longitude)) {
      matches.push({ label: address, latitude, longitude })
    }
  }
  return matches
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
