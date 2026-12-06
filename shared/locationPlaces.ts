export const locationPlaceKinds = ['home', 'work', 'study', 'fitness', 'favorite'] as const
export type LocationPlaceKind = typeof locationPlaceKinds[number]

export interface LocationPlace {
  id: string
  name: string
  kind: LocationPlaceKind
  latitude: number
  longitude: number
  radius: number
}

export const maxSavedLocationPlaces = 40

export function isLocationPlace(value: unknown): value is LocationPlace {
  if (!value || typeof value !== 'object') return false
  const place = value as LocationPlace
  return typeof place.id === 'string' && /^[a-f0-9-]{36}$/.test(place.id) &&
    typeof place.name === 'string' && place.name.trim().length > 0 && place.name.length <= 60 &&
    locationPlaceKinds.includes(place.kind) && Number.isFinite(place.latitude) && Math.abs(place.latitude) <= 90 &&
    Number.isFinite(place.longitude) && Math.abs(place.longitude) <= 180 &&
    Number.isInteger(place.radius) && place.radius >= 50 && place.radius <= 1000
}
