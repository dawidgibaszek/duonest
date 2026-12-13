export const activities = ['stationary', 'walking', 'running', 'cycling', 'vehicle', 'unknown'] as const
export type LocationActivity = typeof activities[number]
export type LocationPoint = [
  capturedAtMs: number, lat: number, lng: number, accuracyMeters: number,
  activity: LocationActivity, confidence: number
]

export const tripIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const maxRecordedAccuracyMeters = 70
export const futureClockToleranceMs = 30_000

function isNumberBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function isLocationPoint(value: unknown, maxTimestamp: number, maxAccuracy: number): value is LocationPoint {
  return Array.isArray(value) && value.length === 6 && Number.isSafeInteger(value[0]) &&
    isNumberBetween(value[0], 1, maxTimestamp) &&
    isNumberBetween(value[1], -90, 90) && isNumberBetween(value[2], -180, 180) &&
    isNumberBetween(value[3], 0, maxAccuracy) && activities.includes(value[4]) &&
    isNumberBetween(value[5], 0, 1)
}
