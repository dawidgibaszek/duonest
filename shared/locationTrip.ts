const activities = ['stationary', 'walking', 'running', 'cycling', 'vehicle', 'unknown'] as const
export type LocationActivity = typeof activities[number]
export type LocationPoint = [
  capturedAtMs: number, lat: number, lng: number, accuracyMeters: number,
  activity: LocationActivity, confidence: number
]

interface TimeRange {
  startedAt: number
  endedAt: number
}

interface Segment extends TimeRange {
  activity: LocationActivity
  distanceMeters: number
  startIndex: number
  endIndex: number
}

interface Stop extends TimeRange {
  lat: number
  lng: number
}

const futureClockToleranceMs = 30_000
const maxGapSeconds = 75
const maxPlausibleSpeedMps = 120
const maxRecordedAccuracyMeters = 70

function isNumberBetween(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isLocationPoint(value: unknown, now: number): value is LocationPoint {
  return Array.isArray(value) && value.length === 6 && Number.isSafeInteger(value[0]) &&
    isNumberBetween(value[0], 1, now + futureClockToleranceMs) &&
    isNumberBetween(value[1], -90, 90) && isNumberBetween(value[2], -180, 180) &&
    isNumberBetween(value[3], 0, 100_000) && activities.includes(value[4]) &&
    isNumberBetween(value[5], 0, 1)
}

export function parseTripUpload(body: unknown, now: number) {
  const upload = body as { version?: unknown; tripId?: unknown; points?: unknown } | null
  if (upload?.version !== 1 || typeof upload.tripId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(upload.tripId) ||
      !Array.isArray(upload.points) || upload.points.length < 3 || upload.points.length > 1200 ||
      !upload.points.every(point => isLocationPoint(point, now))) {
    throw new Error('Invalid location trip')
  }
  return { tripId: upload.tripId, points: upload.points as LocationPoint[] }
}

function distanceMeters(from: LocationPoint, to: LocationPoint) {
  const radians = Math.PI / 180
  const latitude1 = from[1] * radians
  const latitude2 = to[1] * radians
  const halfLatitude = Math.sin((latitude2 - latitude1) / 2)
  const halfLongitude = Math.sin((to[2] - from[2]) * radians / 2)
  const haversine = halfLatitude ** 2 + Math.cos(latitude1) * Math.cos(latitude2) * halfLongitude ** 2
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, haversine)))
}

function elapsedSeconds(from: LocationPoint, to: LocationPoint) {
  return (to[0] - from[0]) / 1000
}

function hasIndependentPositions(points: LocationPoint[], requireGap: boolean) {
  let origin = points[0]
  let second: LocationPoint | undefined
  let hasGap = false
  let hasThreeSites = false
  let leftArea = false
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1]
    const point = points[index]
    const seconds = elapsedSeconds(previous, point)
    if (distanceMeters(previous, point) - previous[3] - point[3] > maxPlausibleSpeedMps * seconds) {
      origin = point
      second = undefined
      hasGap = false
      hasThreeSites = false
      leftArea = false
      continue
    }
    if (seconds > maxGapSeconds) hasGap = true
    const fromOrigin = distanceMeters(origin, point)
    if (fromOrigin > Math.max(250, 4 * (origin[3] + point[3]))) leftArea = true
    if (fromOrigin > Math.max(50, 2 * (origin[3] + point[3]))) {
      if (!second) second = point
      else if (distanceMeters(second, point) > Math.max(50, 2 * (second[3] + point[3]))) hasThreeSites = true
    }
    if ((!requireGap || hasGap) && hasThreeSites && leftArea) return true
  }
  return false
}

function orderedObservations(input: readonly LocationPoint[]) {
  const ordered = input.filter(point => point[3] <= maxRecordedAccuracyMeters)
    .sort((a, b) => a[0] - b[0] || a[3] - b[3] || b[5] - a[5] ||
      a[1] - b[1] || a[2] - b[2] || activities.indexOf(a[4]) - activities.indexOf(b[4]))
  const unique: LocationPoint[] = []
  for (const point of ordered) {
    if (unique.length === 0 || elapsedSeconds(unique[unique.length - 1], point) >= 1) unique.push(point)
  }

  return unique.filter((point, index) => {
    const before = unique[index - 1]
    const after = unique[index + 1]
    if (!before || !after || elapsedSeconds(before, after) > maxGapSeconds) return true
    const inbound = distanceMeters(before, point)
    const outbound = distanceMeters(point, after)
    const direct = distanceMeters(before, after)
    // Drop an isolated out-and-back fix when the adjacent observations support each other.
    const accuracy = Math.max(before[3], point[3], after[3])
    const detour = inbound + outbound - direct
    const returnJump = Math.min(inbound, outbound) > Math.max(100, 4 * accuracy) &&
      direct < Math.min(inbound, outbound) * 0.35 &&
      elapsedSeconds(before, after) < 25
    return !returnJump && (detour <= 4 * accuracy ||
      inbound / elapsedSeconds(before, point) <= maxPlausibleSpeedMps ||
      outbound / elapsedSeconds(point, after) <= maxPlausibleSpeedMps ||
      direct / elapsedSeconds(before, after) > maxPlausibleSpeedMps)
  })
}

function isGap(from: LocationPoint, to: LocationPoint, seconds: number, meters: number) {
  return seconds > maxGapSeconds || meters - from[3] - to[3] > maxPlausibleSpeedMps * seconds
}

function findStops(points: LocationPoint[], gaps: boolean[]) {
  const stops: Stop[] = []
  const stationaryEdges = new Set<number>()
  for (let start = 0; start < points.length - 1;) {
    const anchor = points[start]
    let best = anchor
    let end = start
    while (end < points.length - 1 && !gaps[end + 1]) {
      const next = points[end + 1]
      const radius = Math.max(12, Math.min(35, (anchor[3] + next[3]) / 2))
      if (distanceMeters(anchor, next) > radius) break
      if (next[3] < best[3]) best = next
      end += 1
    }
    if (elapsedSeconds(anchor, points[end]) < 30) {
      start += 1
      continue
    }
    stops.push({ startedAt: anchor[0], endedAt: points[end][0], lat: best[1], lng: best[2] })
    for (let index = start + 1; index <= end; index++) stationaryEdges.add(index)
    start = end + 1
  }
  return { stops, stationaryEdges }
}

function edgeActivity(from: LocationPoint, to: LocationPoint, speed: number): LocationActivity {
  if (!speed) return 'stationary'
  if (from[5] < 0.6 || to[5] < 0.6 || from[4] !== to[4]) return 'unknown'
  const activity = to[4]
  const maxActivitySpeed = { walking: 4, running: 9, cycling: 26, vehicle: maxPlausibleSpeedMps }
  if (activity === 'stationary' || activity === 'unknown' || speed > maxActivitySpeed[activity]) return 'unknown'
  return activity
}

export function processLocationTrip(input: readonly LocationPoint[]) {
  const points = orderedObservations(input)
  if (points.length < 3) return null
  const trip = measureTrip(points)
  if (trip || !hasIndependentPositions(points, false)) return trip
  if (points.slice(1).some((point, index) => {
    const previous = points[index]
    return isGap(previous, point, elapsedSeconds(previous, point), distanceMeters(previous, point))
  })) return null

  // During a slow walk each individual step can be smaller than GPS uncertainty.
  // Remeasure between observed positions far enough apart to distinguish movement.
  const spaced = [points[0]]
  for (let index = 1; index < points.length - 1; index++) {
    const anchor = spaced[spaced.length - 1]
    const point = points[index]
    const next = points[index + 1]
    if (distanceMeters(anchor, point) > Math.max(12, anchor[3] + point[3]) ||
        elapsedSeconds(anchor, next) > maxGapSeconds) spaced.push(point)
  }
  spaced.push(points[points.length - 1])
  return spaced.length >= 3 && spaced.length < points.length ? measureTrip(spaced) : null
}

function measureTrip(points: LocationPoint[]) {
  const first = points[0]
  const leftStartArea = points.some(point =>
    distanceMeters(first, point) >= Math.max(25, 0.8 * (first[3] + point[3])))
  if (!leftStartArea) return null

  const edges = points.slice(1).map((point, index) => {
    const previous = points[index]
    const seconds = elapsedSeconds(previous, point)
    const meters = distanceMeters(previous, point)
    return { seconds, meters, missing: isGap(previous, point, seconds, meters) }
  })
  const { stops, stationaryEdges } = findStops(points, [false, ...edges.map(edge => edge.missing)])
  const gaps: TimeRange[] = []
  const segments: Segment[] = []
  const timeline: { speedMps: number | null; distanceMeters: number }[] = [{ speedMps: null, distanceMeters: 0 }]
  const movingByActivity = new Map<LocationActivity, number>()
  let distance = 0
  let movingEdges = 0
  let movingSeconds = 0
  let stoppedSeconds = 0
  let gapSeconds = 0

  edges.forEach(({ seconds, meters, missing }, edgeIndex) => {
    const index = edgeIndex + 1
    const from = points[edgeIndex]
    const to = points[index]
    if (missing) {
      gapSeconds += seconds
      gaps.push({ startedAt: from[0], endedAt: to[0] })
      timeline.push({ speedMps: null, distanceMeters: distance })
      return
    }

    const drift = Math.max(1.5, Math.min(6, (from[3] + to[3]) / 5))
    const movement = stationaryEdges.has(index) || meters <= drift ? 0 : meters
    const speed = movement / seconds
    const activity = edgeActivity(from, to, speed)
    if (movement) {
      movingEdges += 1
      movingSeconds += seconds
      movingByActivity.set(activity, (movingByActivity.get(activity) ?? 0) + seconds)
    } else {
      stoppedSeconds += seconds
    }
    distance += movement
    const segment = segments[segments.length - 1]
    if (segment?.activity === activity && segment.endIndex === edgeIndex) {
      segment.endedAt = to[0]
      segment.endIndex = index
      segment.distanceMeters += movement
    } else {
      segments.push({
        activity, startedAt: from[0], endedAt: to[0], distanceMeters: movement, startIndex: edgeIndex, endIndex: index
      })
    }
    timeline.push({ speedMps: speed, distanceMeters: distance })
  })
  const enoughCoverage = distance >= 35 && movingSeconds >= 15 && movingEdges >= 2
  if (!enoughCoverage && (!gaps.length || !hasIndependentPositions(points, true))) return null

  // A noisy position affects up to two adjacent speeds. Require more supporting observations.
  let maxSpeedMps: number | null = null
  for (let index = 3; index < timeline.length - 2; index++) {
    const window = timeline.slice(index - 2, index + 3).map(sample => sample.speedMps)
    if (window.some(speed => speed === null)) continue
    const median = window.sort((a, b) => a - b)[2]
    maxSpeedMps = Math.max(maxSpeedMps ?? 0, median)
  }

  const activity = [...movingByActivity].find(([, seconds]) => seconds > movingSeconds * 0.55)?.[0] ?? 'unknown'
  const startedAt = first[0]
  const endedAt = points[points.length - 1][0]
  return {
    startedAt, endedAt, distanceMeters: distance, movingSeconds, stoppedSeconds, gapSeconds,
    averageSpeedMps: enoughCoverage ? distance / ((endedAt - startedAt) / 1000) : undefined,
    movingSpeedMps: enoughCoverage ? distance / movingSeconds : undefined,
    maxSpeedMps, activity, points, segments, stops, gaps, timeline
  }
}
