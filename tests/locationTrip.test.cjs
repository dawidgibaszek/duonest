const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseTripUpload, processLocationTrip } = require('../shared/locationTrip.ts')

const start = Date.UTC(2026, 9, 25, 0, 58)
const tripId = 'c0d26de8-e519-4dda-89f3-823ff0ef7896'
const metersPerDegree = 111194.9266

function point(seconds, east, activity = 'walking', accuracy = 4, confidence = 0.9, north = 0) {
  return [start + seconds * 1000, north / metersPerDegree, east / metersPerDegree, accuracy, activity, confidence]
}

function approximately(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≈ ${expected}`)
}

test('validates the wire version, route bounds and point shape without echoing private input', () => {
  const body = { version: 1, tripId, points: [point(0, 0), point(10, 15), point(20, 30)] }
  assert.deepEqual(parseTripUpload(body, start + 30000), { tripId, points: body.points })
  assert.deepEqual(parseTripUpload(body, start + 100 * 86_400_000).points, body.points)
  const olderTrip = { ...body, points: [...body.points, point(25, 45, 'walking', 80)] }
  assert.deepEqual(parseTripUpload(olderTrip, start + 30000).points, olderTrip.points)
  for (const invalid of [
    { ...body, version: 2 },
    { ...body, tripId: '../private' },
    { ...body, points: body.points.slice(0, 2) },
    { ...body, points: Array.from({ length: 1201 }, () => point(0, 0)) },
    { ...body, points: [...body.points, point(61, 40)] },
    { ...body, points: [...body.points, point(20, 40, 'vehicle', 4, 1.1)] },
    { ...body, points: [...body.points, point(20, 40, 'driver')] },
    { ...body, points: [...body.points, point(20, 40, 'running', 4, 0.9, Infinity)] }
  ]) {
    assert.throws(() => parseTripUpload(invalid, start + 30000), { message: 'Invalid location trip' })
  }
})

test('rejects hours of indoor drift as a trip even with ambiguous activity', () => {
  const samples = Array.from({ length: 720 }, (_, index) =>
    point(index * 30, (index % 7 - 3) * 4, 'unknown', 32, 0.15, index % 8 - 4))
  assert.equal(processLocationTrip(samples), null)
  const wideDrift = Array.from({ length: 720 }, (_, index) =>
    point(index * 30, (index % 2) * 70, 'unknown', 60, 0.15))
  assert.equal(processLocationTrip(wideDrift), null)
  const settledFix = [point(0, 60), point(25, 0), point(60, 0), point(90, 0)]
  assert.equal(processLocationTrip(settledFix), null)
})

test('deduplicates and sorts measurements and uses elapsed time for averages', () => {
  const samples = [point(0, 0), point(10, 15), point(29, 55), point(35, 65), point(45, 80), point(55, 96)]
  const worseDuplicate = point(29, 190, 'vehicle', 55)
  const route = processLocationTrip([worseDuplicate, ...samples.slice().reverse()])
  assert.deepEqual(route.points, samples)
  assert.equal(route.activity, 'walking')
  assert.equal(route.movingSeconds, 55)
  approximately(route.distanceMeters, 96)
  approximately(route.averageSpeedMps, 96 / 55)
  approximately(route.movingSpeedMps, 96 / 55)
  approximately(route.maxSpeedMps, 1.6)
})

test('a short halt keeps one trip and separates stopped time from moving time', () => {
  const points = [point(0, 0, 'vehicle'), point(10, 40, 'vehicle'), point(20, 80, 'vehicle'),
    point(30, 80, 'stationary'), point(45, 80, 'stationary'), point(58, 80, 'stationary'),
    point(68, 120, 'vehicle'), point(78, 160, 'vehicle'), point(88, 200, 'vehicle')]
  const route = processLocationTrip(points)
  approximately(route.distanceMeters, 200)
  assert.equal(route.movingSeconds, 50)
  assert.equal(route.stoppedSeconds, 38)
  assert.deepEqual(route.stops, [{ startedAt: points[2][0], endedAt: points[5][0], lat: points[2][1], lng: points[2][2] }])
  approximately(route.averageSpeedMps, 200 / 88)
  approximately(route.movingSpeedMps, 4)
  assert.equal(route.gapSeconds, 0)
})

test('removes an isolated jump and breaks the displayed route at a tunnel gap', () => {
  const points = [point(0, 0, 'vehicle'), point(5, 65, 'vehicle'), point(10, 5000, 'vehicle'),
    point(15, 195, 'vehicle'), point(20, 260, 'vehicle'),
    point(140, 1800, 'vehicle'), point(145, 1865, 'vehicle'), point(155, 1995, 'vehicle')]
  const route = processLocationTrip(points)
  assert.equal(route.points.includes(points[2]), false)
  assert.equal(route.gapSeconds, 120)
  assert.deepEqual(route.gaps, [{ startedAt: points[4][0], endedAt: points[5][0] }])
  assert.deepEqual(route.segments.map(({ startIndex, endIndex }) => [startIndex, endIndex]), [[0, 3], [4, 6]])
  approximately(route.distanceMeters, 455)
  assert.equal(route.timeline[4].speedMps, null)
  assert.equal(route.timeline[4].distanceMeters, route.timeline[3].distanceMeters)
  assert.equal(route.maxSpeedMps, null)
})

test('keeps transport segments but leaves contradictory or missing classifications unknown', () => {
  const route = processLocationTrip([
    point(0, 0), point(10, 15), point(20, 30), point(30, 45),
    point(40, 100, 'vehicle'), point(50, 180, 'vehicle'), point(60, 260, 'vehicle'),
    point(70, 275, 'cycling', 4, 0.2), point(80, 290, 'cycling', 4, 0.2)
  ])
  assert.deepEqual(route.segments.map(segment => segment.activity), ['walking', 'unknown', 'vehicle', 'unknown'])
  assert.equal(route.activity, 'unknown')
})

test('one plausible but noisy position cannot set the peak speed', () => {
  const samples = Array.from({ length: 11 }, (_, index) =>
    point(index * 5, index * 20, 'vehicle', 4, 0.9, index === 5 ? 40 : 0))
  const route = processLocationTrip(samples)
  assert.equal(route.points.length, 11)
  approximately(route.maxSpeedMps, 4)
})

test('a vehicle crossing the antimeridian follows the shorter geodesic', () => {
  const points = [179.9995, 179.99975, -180, -179.99975].map((lng, index) => {
    const sample = point(index * 10, 0, 'vehicle')
    sample[2] = lng
    return sample
  })
  const route = processLocationTrip(points)
  approximately(route.distanceMeters, 0.00075 * metersPerDegree)
  assert.equal(route.gapSeconds, 0)
  assert.equal(route.activity, 'vehicle')
})

test('keeps a recorded 100 km drive at the upper end of supported GPS accuracy', () => {
  const points = Array.from({ length: 251 }, (_, index) => point(index * 16, index * 400, 'vehicle', 70))
  const upload = parseTripUpload({ version: 1, tripId, points }, points.at(-1)[0])
  const route = processLocationTrip(upload.points)
  approximately(route.distanceMeters, 100000)
  assert.equal(route.gapSeconds, 0)
})

test('keeps a sparsely recorded bus ride without drawing a route or estimating missing distance', () => {
  const points = Array.from({ length: 46 }, (_, index) => point(index * 88, index * 2200, 'vehicle', 40))
  const route = processLocationTrip(points)
  assert.equal(route.endedAt, points.at(-1)[0])
  assert.equal(route.gapSeconds, 45 * 88)
  assert.equal(route.distanceMeters, 0)
  assert.equal(route.movingSpeedMps, undefined)
  assert.deepEqual(route.segments, [])
})

test('does not treat isolated or repeating jumps with missing samples as trips', () => {
  const points = [point(0, 0), point(88, 2200), point(176, 0), point(264, 0)]
  assert.equal(processLocationTrip(points), null)
  assert.equal(processLocationTrip([...points, point(352, 2200), point(440, 0)]), null)
  // Two unrelated clusters separated by an impossible jump cannot corroborate each other.
  assert.equal(processLocationTrip([point(0, 0), point(90, 100), point(180, 90_000), point(270, 90_100)]), null)
})

test('keeps an hour of sparse walking fixes while leaving unobserved distance unknown', () => {
  const points = Array.from({ length: 42 }, (_, index) => point(index * 90, index * 120))
  const route = processLocationTrip(points)
  assert.deepEqual(route.points, points)
  assert.equal(route.gapSeconds, 41 * 90)
  assert.equal(route.distanceMeters, 0)
})

test('keeps an hour of continuous walking with steps smaller than the GPS uncertainty', () => {
  const points = Array.from({ length: 721 }, (_, i) => point(i * 5, i * 5, 'walking', 20))
  const trip = processLocationTrip(points)
  assert.equal(trip.startedAt, points[0][0])
  assert.equal(trip.endedAt, points.at(-1)[0])
  approximately(trip.distanceMeters, 3600)
  assert.equal(trip.gapSeconds, 0)
  assert.equal(trip.activity, 'walking')
})

test('one measured section and a gap can corroborate a trip', () => {
  for (const [middle, measured] of [[point(30, 100), 100], [point(150, 900), 100]]) {
    const points = [point(0, 0), middle, point(180, 1_000)]
    const route = processLocationTrip(points)
    assert.deepEqual(route.points, points)
    assert.equal(route.gapSeconds, 150)
    approximately(route.distanceMeters, measured)
  }
})
