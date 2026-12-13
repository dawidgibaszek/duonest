import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarDays, dayTimeline, localPlanDate, planRange, shiftDay, shiftMonth } from '../utils/calendarDates'

test('timeline splits overlaps, reuses available columns and clips overnight plans', () => {
  const date = '2026-12-14'
  const entry = (from: string, to: string) => ({
    start: new Date(from), end: new Date(to), allDay: false
  })
  const slots = dayTimeline([
    entry('2026-12-13T23:00', date + 'T09:00'),
    entry(date + 'T08:00', date + 'T10:00'),
    entry(date + 'T09:00', date + 'T10:00'),
    entry(date + 'T10:00', '2026-12-15T01:00'),
    { start: new Date(date + 'T00:00'), end: null, allDay: true }
  ], date)
  assert.deepEqual(slots.map(s => [s.from, s.until, s.column, s.columns]), [
    [0, 540, 0, 2], [480, 600, 1, 2], [540, 600, 0, 2], [600, 1440, 0, 1]
  ])
})

test('timeline reserves space for short plans and clips missing end times at midnight', () => {
  const day = '2026-12-14'
  const slots = dayTimeline([
    { start: new Date(day + 'T23:50'), end: null, allDay: false },
    { start: new Date(day + 'T09:00'), end: new Date(day + 'T09:05'), allDay: false },
    { start: new Date(day + 'T09:15'), end: null, allDay: false }
  ], day)
  assert.deepEqual(slots.map(s => [s.from, s.until, s.columns]), [
    [540, 570, 2], [555, 615, 2], [1430, 1440, 1]
  ])
})

test('calendar grids start on Monday and span complete weeks', () => {
  const month = calendarDays('2026-03-15', false)
  assert.equal(month.length, 42)
  assert.equal(month[0], '2026-02-23')
  assert.equal(month.at(-1), '2026-04-05')
  assert.deepEqual(calendarDays('2027-01-03', true), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'
  ])
})

test('month navigation clamps to the last valid date', () => {
  assert.equal(shiftMonth('2028-01-31', 1), '2028-02-29')
  assert.equal(shiftMonth('2026-03-31', -1), '2026-02-28')
  assert.equal(shiftMonth('2026-12-31', 1), '2027-01-31')
})

test('overnight plans occupy each local day except a midnight-only endpoint', () => {
  const start_time = '2026-12-31T23:30:00'
  assert.equal(planRange({ start_time, end_time: '2027-01-01T01:30:00' })?.last, '2027-01-01')
  assert.equal(planRange({ start_time, end_time: '2027-01-01T00:00:00' })?.last, '2026-12-31')
  assert.equal(planRange({ start_time, end_time: null })?.last, '2026-12-31')
  assert.equal(planRange({ start_time: 'invalid' }), null)
})

test('local dates reject missing wall times and keep the original repeated hour', () => {
  const previous = process.env.TZ
  process.env.TZ = 'Europe/Warsaw'
  try {
    assert.equal(localPlanDate('2026-02-29', '12:00'), null)
    assert.equal(localPlanDate('2026-03-29', '02:30'), null)
    assert.equal(shiftDay('2026-03-29', 1), '2026-03-30')
    const original = new Date('2026-10-25T02:30:00+01:00')
    assert.equal(localPlanDate('2026-10-25', '02:30', original), original)
    assert.equal(localPlanDate('2026-10-25', '03:30', original)?.toISOString(), '2026-10-25T02:30:00.000Z')
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})
