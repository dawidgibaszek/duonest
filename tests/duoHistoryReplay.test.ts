import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { LocationTrip } from '../composables/useDuoLocationHistory'
import { historyDistance, historyDuration, historyFrame, historyRoute, historyThumbnailPath } from '../utils/duoHistoryReplay'

test('short trips retain meter precision and partial minutes in the list and replay', () => {
  assert.equal(historyDistance(39.8), '40 m')
  assert.equal(historyDistance(1250), '1,3 km')
  assert.equal(historyDuration(0), '0 min')
  assert.equal(historyDuration(28), '<1 min')
  assert.equal(historyDuration(3600), '1 godz.')
  assert.equal(historyDuration(3720), '1 godz. 2 min')
})

const time = Date.UTC(2026, 10, 1, 23, 59, 20)
const trip: LocationTrip = {
  tripId: '00000000-0000-4000-8000-000000000001',
  startedAt: time,
  endedAt: time + 120_000,
  distanceMeters: 80,
  activity: 'walking',
  points: [
    [time, 50, 179.9995, 6, 'walking', .9],
    [time + 10_000, 50, -179.9995, 6, 'walking', .9],
    [time + 110_000, 50.002, -179.995, 6, 'walking', .9],
    [time + 120_000, 50.0022, -179.995, 6, 'walking', .9]
  ],
  gaps: [{ startedAt: time + 10_000, endedAt: time + 110_000 }],
  stops: [],
  segments: [],
  timeline: [
    { speedMps: null, distanceMeters: 0 },
    { speedMps: 2, distanceMeters: 30 },
    { speedMps: null, distanceMeters: 30 },
    { speedMps: 3, distanceMeters: 80 }
  ]
}

test('history geometry never bridges a sampling gap', () => {
  const paths = historyRoute(trip)
  assert.equal(paths.length, 2)
  assert.deepEqual(paths[0]?.at(-1), [50, -179.9995])
  assert.deepEqual(paths[1]?.[0], [50.002, -179.995])
  assert.equal(historyFrame(trip, time + 60_000), null)
  assert.deepEqual(historyFrame(trip, time + 110_000)?.position, [50.002, -179.995])
})

test('replay crosses the antimeridian along the shorter arc', () => {
  const frame = historyFrame(trip, time + 5_000)
  assert.equal(Math.abs(frame!.position[1]), 180)
  assert.equal(frame!.distanceMeters, 15)
  assert.equal(frame!.activity, 'walking')
})

test('route thumbnail keeps gaps separate and fits a dateline crossing in its frame', () => {
  const path = historyThumbnailPath(trip)
  assert.equal((path.match(/M/g) ?? []).length, 2)
  assert.equal((path.match(/L/g) ?? []).length, 2)
  const coordinates = path.match(/\d+\.\d+/g)?.map(Number) ?? []
  assert.equal(coordinates.length, 8)
  assert.ok(coordinates.every(coordinate => coordinate >= 7 && coordinate <= 41))
})
