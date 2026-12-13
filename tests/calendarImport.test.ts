import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseIcsContent } from '../utils/calendarImport'
import { getCategoryLabelPl } from '../utils/calendarSync'

const now = new Date('2026-03-20T12:00:00Z')
const calendar = (...parts: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...parts, 'END:VCALENDAR', ''].join('\r\n')
const event = (...properties: string[]) => ['BEGIN:VEVENT', 'UID:example@sample.invalid', ...properties, 'END:VEVENT'].join('\r\n')

test('imports Outlook TZID values accurately across the daylight-saving transition', () => {
  for (const zone of ['Central European Standard Time', 'Central Europe Standard Time', 'W. Europe Standard Time']) {
    const [first, second] = parseIcsContent(calendar(event(
      `DTSTART;TZID="${zone}":20260323T090000`,
      'DURATION:PT1H30M', 'RRULE:FREQ=WEEKLY;COUNT=2', 'SUMMARY:Spotkanie'
    )), now)
    assert.equal(first.startTime, '2026-03-23T08:00:00.000Z')
    assert.equal(first.endTime, '2026-03-23T09:30:00.000Z')
    assert.equal(second.startTime, '2026-03-30T07:00:00.000Z')
    assert.equal(second.endTime, '2026-03-30T08:30:00.000Z')
  }
})

test('preserves text and category without reading the alarm as event metadata', () => {
  const [item] = parseIcsContent(calendar(event(
    'DTSTART:20260323T090000Z', 'SUMMARY:Zażółć\\, gęślą',
    'DESCRIPTION:Pierwszy wiersz\\ndrugi', 'LOCATION:Warszawa\\; Rondo', ' sala A',
    'CATEGORIES:' + getCategoryLabelPl('trip'),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'DESCRIPTION:Alarm', 'END:VALARM'
  )), now)
  assert.equal(item.title, 'Zażółć, gęślą')
  assert.equal(item.description, 'Pierwszy wiersz\ndrugi')
  assert.equal(item.location, 'Warszawa; Rondosala A')
  assert.equal(item.category, 'trip')
})

test('retains older one-off days and uses midnight with an exclusive end for all-day events', () => {
  const [item] = parseIcsContent(calendar(
    'X-WR-TIMEZONE:Pacific/Auckland',
    event('DTSTART;VALUE=DATE:20251218', 'DTEND;VALUE=DATE:20251220')
  ), now)
  assert.equal(item.startTime, new Date('2025-12-18T00:00:00').toISOString())
  assert.equal(item.endTime, new Date('2025-12-20T00:00:00').toISOString())
})

test('applies exceptions and replaces moved or cancelled recurring instances', () => {
  const items = parseIcsContent(calendar(
    event(
      'DTSTART;TZID=America/New_York:20260323T090000', 'DURATION:PT1H',
      'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=America/New_York:20260406T090000',
      'SUMMARY:Zajęcia', 'LOCATION:Sala A'
    ),
    event('RECURRENCE-ID;TZID=America/New_York:20260330T090000', 'DTSTART:20260402T080000Z', 'LOCATION:'),
    event('RECURRENCE-ID:20260413T130000Z', 'STATUS:CANCELLED')
  ), now)
  assert.deepEqual(items.map(item => item.startTime), ['2026-03-23T13:00:00.000Z', '2026-04-02T08:00:00.000Z'])
  assert.equal(items[1].title, 'Zajęcia')
  assert.equal(items[1].endTime, '2026-04-02T09:00:00.000Z')
  assert.equal(items[1].location, undefined)
})

test('rejects invalid starts and unsupported zones without substituting the current date', () => {
  for (const component of [
    event('SUMMARY:Zajęcia'), event('DTSTART:20260230T100000Z'),
    event('DTSTART;TZID=Unknown/City:20260323T090000')
  ]) {
    assert.throws(() => parseIcsContent(calendar(component), now), {
      message: 'Nie udało się odczytać kalendarza iCalendar.'
    })
  }
})
