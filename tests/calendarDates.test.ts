import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarBars, calendarDays, dayTimeline, localPlanDate, planRange, shiftDay, shiftMonth } from '../utils/calendarDates'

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

test('calendar bars wrap at Monday, avoid overlaps and count overflow on each affected day', () => {
  const days = calendarDays('2026-12-13', false)
  const trip = { first: '2026-12-12', last: '2026-12-15' }
  const dinner = { first: '2026-12-13', last: '2026-12-13' }
  const visit = { first: '2026-12-13', last: '2026-12-14' }
  const grid = calendarBars(days, [trip, dinner, visit], 2)
  assert.deepEqual(grid[12].bars, [{ plan: trip, row: 0, span: 2 }])
  assert.deepEqual(grid[13].bars, [{ plan: dinner, row: 1, span: 1 }])
  assert.equal(grid[13].hidden, 1)
  assert.deepEqual(grid[14].bars, [{ plan: trip, row: 0, span: 2 }, { plan: visit, row: 1, span: 1 }])
  assert.equal(grid[14].hidden, 0)
  assert.equal(grid[15].bars.length, 0)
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

test('a later day still shows a trip when its first day is full', () => {
  const days = calendarDays('2026-12-15', true)
  const busy = { first: days[0], last: days[0] }
  const trip = { first: days[0], last: days[2] }
  const grid = calendarBars(days, [busy, trip], 1)
  assert.equal(grid[0].hidden, 1)
  assert.deepEqual(grid[1].bars, [{ plan: trip, row: 0, span: 2 }])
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
