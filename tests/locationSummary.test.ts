import assert from 'node:assert/strict'
import { test } from 'node:test'
import { locationPeriodBounds, summarizeLocationTrips } from '../shared/locationSummary'

test('calendar periods use local boundaries through a daylight saving change', () => {
  const previous = process.env.TZ
  process.env.TZ = 'Europe/Warsaw'
  try {
    const spring = locationPeriodBounds('2026-03-29', 'day')
    const autumn = locationPeriodBounds('2026-10-25', 'day')
    assert.equal(spring.to - spring.from, 23 * 3_600_000)
    assert.equal(autumn.to - autumn.from, 25 * 3_600_000)
    const week = locationPeriodBounds('2026-03-29', 'week')
    assert.equal(new Date(week.from).getDay(), 1)
    assert.equal(new Date(week.to).getDate(), 30)
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('summary counts measured distance once and preserves gaps and activity splits', () => {
  const { from, to } = locationPeriodBounds('2026-04-04', 'day')
  const trip = {
    tripId: 'trip',
    startedAt: to - 30_000,
    endedAt: to + 30_000,
    distanceMeters: 500,
    gapSeconds: 10,
    segments: [{ activity: 'vehicle', distanceMeters: 400 }, { activity: 'walking', distanceMeters: 100 }]
  }
  const summary = summarizeLocationTrips([trip, trip, { ...trip, tripId: 'later', startedAt: to }], from, to)
  assert.equal(summary.count, 1)
  assert.equal(summary.distanceMeters, 500)
  assert.equal(summary.durationSeconds, 60)
  assert.equal(summary.gapSeconds, 10)
  assert.deepEqual(summary.days, [[from, 500]])
  assert.deepEqual(summary.activities, [['vehicle', 400], ['walking', 100]])
  assert.equal(summarizeLocationTrips([], from, to).averageMeters, undefined)
})

test('counts trips with only gaps without adding a zero distance to the average', () => {
  const { from, to } = locationPeriodBounds('2026-04-04', 'day')
  const gap = { tripId: 'gap', startedAt: from, endedAt: from + 900_000, distanceMeters: 0, gapSeconds: 900, segments: [] }
  const measured = { ...gap, tripId: 'measured', distanceMeters: 1000, gapSeconds: 0 }
  const summary = summarizeLocationTrips([gap, measured], from, to)
  assert.equal(summary.count, 2)
  assert.equal(summary.gapSeconds, 900)
  assert.equal(summary.averageMeters, 1000)
  assert.deepEqual(summarizeLocationTrips([gap], from, to).days, [])
})
