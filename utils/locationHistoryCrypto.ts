import { parseTripUpload, processLocationTrip } from '../shared/locationTrip.ts'

export interface EncryptedHistoryTrip {
  tripId: string
  receivedAt?: number
  owner: { keyId: string; nonce: string; ciphertext: string }
}

export function processDecryptedHistoryTrip(expectedTripId: string, payload: string) {
  const { tripId, points } = parseTripUpload(JSON.parse(payload), Date.now())
  if (tripId !== expectedTripId) throw new Error('location_history_invalid_envelope')
  return processLocationTrip(points)
}
