const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseCalendarFeed } = require('../lib/calendarIcs')

const now = new Date('2026-03-20T12:00:00Z')
const feed = (...components) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...components, 'END:VCALENDAR', ''].join('\r\n')
const event = (...properties) => ['BEGIN:VEVENT', 'UID:physics@test.invalid', ...properties, 'END:VEVENT'].join('\r\n')
const parse = (...components) => parseCalendarFeed(feed(...components), now)

test('floating university times default to Warsaw, including DST and a duration', () => {
  const [first, second] = parse(event(
    'DTSTART:20260323T090000', 'DURATION:PT1H30M', 'RRULE:FREQ=WEEKLY;COUNT=2',
    'SUMMARY;LANGUAGE=pl:Fizyka', ' kwantowa', 'LOCATION:Aula\\, 301'
  ))
  assert.equal(first.start, '2026-03-23T08:00:00.000Z')
  assert.equal(first.end, '2026-03-23T09:30:00.000Z')
  assert.equal(second.start, '2026-03-30T07:00:00.000Z')
  assert.equal(second.end, '2026-03-30T08:30:00.000Z')
  assert.equal(first.title, 'Fizykakwantowa')
  assert.equal(first.location, 'Aula, 301')
  assert.notEqual(first.id, second.id)
})

test('recurrences handle EXDATE, RDATE, cancelled and moved instances, keeping stable IDs', () => {
  const master = event(
    'DTSTART;TZID=Europe/Warsaw:20260323T090000', 'DTEND;TZID=Europe/Warsaw:20260323T103000',
    'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Fizyka', 'LOCATION:101',
    'EXDATE;TZID=Europe/Warsaw:20260406T090000', 'RDATE:20260422T130000Z'
  )
  const moved = event('RECURRENCE-ID;TZID=Europe/Warsaw:20260330T090000', 'DTSTART:20260402T080000Z', 'LOCATION:102')
  const cancelled = event('RECURRENCE-ID:20260413T070000Z', 'STATUS:CANCELLED')
  const [base, original] = parse(master)
  const results = parse(cancelled, moved, master)
  assert.equal(results.length, 3)
  assert.deepEqual(results[0], base)
  assert.deepEqual(results[1], {
    id: original.id, start: '2026-04-02T08:00:00.000Z', end: '2026-04-02T09:30:00.000Z',
    title: 'Fizyka', location: '102'
  })
  assert.equal(results[2].start, '2026-04-22T13:00:00.000Z')
})

test('all-day dates use exclusive local midnight boundaries even at DST', () => {
  const [day] = parse(event('DTSTART;VALUE=DATE:20260329'))
  assert.equal(day.start, '2026-03-28T23:00:00.000Z')
  assert.equal(day.end, '2026-03-29T22:00:00.000Z')
  const [two] = parse(event('DTSTART;VALUE=DATE:20260329', 'DTEND;VALUE=DATE:20260331'))
  assert.equal(two.end, '2026-03-30T22:00:00.000Z')
  assert.deepEqual(two.dates, { from: '2026-03-29', until: '2026-03-31' })
  const [utc] = parse('X-WR-TIMEZONE:UTC', event('DTSTART;VALUE=DATE:20260329'))
  assert.deepEqual(utc.dates, day.dates)
})

test('latest revision wins, single events keep their IDs after a move, cancellation clears them', () => {
  const a = event('DTSTART:20260320T120000Z', 'SEQUENCE:2')
  const b = event('DTSTART:20260322T120000Z', 'SEQUENCE:3')
  assert.deepEqual(parse(a, b, a), parse(b))
  assert.equal(parse(a)[0].id, parse(b)[0].id)
  assert.deepEqual(parse(b, event('STATUS:CANCELLED', 'SEQUENCE:4')), [])
  assert.deepEqual(parse(), [])
})

test('bounded window includes ongoing events but ignores unrelated historical and distant dates', () => {
  assert.equal(parse(event('DTSTART:20260312T121000Z', 'DURATION:P2D')).length, 1)
  assert.deepEqual(parse(event('DTSTART:20260312T121000Z')), [])
  assert.deepEqual(parse(event('DTSTART:20260718T120000Z')), [])
  const [local] = parse('X-WR-TIMEZONE:Europe/London', event('DTSTART:20260322T090000'))
  assert.equal(local.start, '2026-03-22T09:00:00.000Z')
})

test('rejects invalid feeds, impossible dates, excessive schedules and unsupported zones without leaking data', () => {
  for (const body of [
    '<html>login required</html>', feed().slice(0, -6), feed(event('SUMMARY:private')),
    feed(event('DTSTART:20260230T100000Z')), feed(event('DTSTART;TZID=Mars/Phobos:20260320T100000')),
    feed(event('DTSTART:20260320T100000Z', 'DTEND:20260319T100000Z')),
    feed(event('DTSTART:20260320T100000Z', 'RRULE:FREQ=SECONDLY;COUNT=999999999')),
    feed(event('DTSTART:20260320T100000Z', 'RRULE:FREQ=HOURLY;COUNT=601')),
    feed(event('DTSTART:20260320T100000Z', 'RRULE:FREQ=MINUTELY;INTERVAL=1')),
    feed(event('DTSTART:20260320T100000Z', 'SUMMARY:' + 'X'.repeat(2_097_152)))
  ]) assert.throws(() => parseCalendarFeed(body, now), { message: 'Nie udało się odczytać kalendarza iCalendar.' })
})
