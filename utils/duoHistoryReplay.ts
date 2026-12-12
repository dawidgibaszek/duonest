import type { HistoryCoordinate, LocationTrip } from '~/composables/useDuoLocationHistory'

const distanceFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 })
export function historyDistance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${distanceFormat.format(meters / 1000)} km`
}

export function historyDuration(seconds: number) {
  if (seconds < 60) return seconds > 0 ? '<1 min' : '0 min'
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} godz.${minutes % 60 ? ' ' + minutes % 60 + ' min' : ''}` : `${minutes} min`
}

export function historyRoute(trip: LocationTrip): HistoryCoordinate[][] {
  if (trip.geometry) return trip.geometry
  const paths: HistoryCoordinate[][] = []
  let gap = 0
  let previousAt: number | undefined
  for (const [at, latitude, longitude] of trip.points) {
    while (gap < trip.gaps.length && trip.gaps[gap]!.endedAt < at) gap++
    if (previousAt === undefined || trip.gaps[gap]?.endedAt === at) paths.push([])
    paths.at(-1)!.push([latitude, longitude])
    previousAt = at
  }
  return paths
}

export function historyThumbnailPath(trip: LocationTrip): string {
  const paths = historyRoute(trip)
  const origin = paths[0]?.[0]
  if (!origin) return ''
  const aspect = Math.max(.01, Math.cos(origin[0] * Math.PI / 180))
  const projected = paths.map(path => path.filter((_, index) =>
    index === path.length - 1 || index % Math.max(1, Math.ceil(path.length / 45)) === 0
  ).map(([lat, lng]) => [((((lng - origin[1] + 180) % 360) + 360) % 360 - 180) * aspect, origin[0] - lat]))
  const points = projected.flat()
  const x = points.map(point => point[0]!)
  const y = points.map(point => point[1]!)
  const left = Math.min(...x), right = Math.max(...x), top = Math.min(...y), bottom = Math.max(...y)
  const scale = 34 / Math.max(right - left, bottom - top, .000001)
  return projected.map(path => path.map(([px, py], index) =>
    (index === 0 ? 'M' : 'L') + (24 + (px! - (left + right) / 2) * scale).toFixed(1) +
    ' ' + (24 + (py! - (top + bottom) / 2) * scale).toFixed(1)
  ).join('')).join('')
}

export function historyFrame(trip: LocationTrip, time: number) {
  const points = trip.points
  if (!points.length) return null
  let first = 0
  let last = points.length - 1
  while (first < last) {
    const midpoint = Math.ceil((first + last) / 2)
    if (points[midpoint]![0] <= time) first = midpoint
    else last = midpoint - 1
  }
  const from = points[first]!
  const to = points[first + 1]
  if (time > from[0] && to && trip.gaps.some(gap => time > gap.startedAt && time < gap.endedAt)) return null

  const position: HistoryCoordinate = [from[1], from[2]]
  const sample = trip.timeline[first]
  let distanceMeters = sample?.distanceMeters
  if (to && time > from[0]) {
    const fraction = Math.min(1, (time - from[0]) / (to[0] - from[0]))
    const longitudeDelta = ((to[2] - from[2] + 540) % 360) - 180
    position[0] += fraction * (to[1] - from[1])
    position[1] = ((from[2] + fraction * longitudeDelta + 540) % 360) - 180
    const endDistance = trip.timeline[first + 1]?.distanceMeters
    if (distanceMeters !== undefined && endDistance !== undefined) {
      distanceMeters += (endDistance - distanceMeters) * fraction
    }
  }
  return { position, sample, distanceMeters, activity: from[4] }
}
