import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseIcsContent } from '../utils/calendarImport'
import { generateIcsCalendar, getCalendarFeedUrls, newCalendarEvents, generateGoogleCalendarUrl, generateOutlookCalendarUrl } from '../utils/calendarSync'

const event = {
  id: 'event_123', partnership_id: 'p', title: 'Żółć, ćma; ' + 'Ł'.repeat(60), category: 'trip' as const,
  start_time: '2026-03-29T00:30:00.500Z', created_at: '2026-01-03T08:00:00Z', is_completed: true,
  location: 'Kraków', description: 'Sala 1\n\nPunkt A; punkt B'
}

test('calendar exports preserve identity and round-trip without duplicate plans', () => {
  const text = generateIcsCalendar([event])
  assert.match(text, /UID:event_123@duonestapp.pl/)
  assert.doesNotMatch(text, /STATUS:COMPLETED/)
  assert.ok(text.split('\r\n').every(line => Buffer.byteLength(line) <= 75))
  const [parsed] = parseIcsContent(text)
  assert.equal(parsed.title, event.title)
  assert.equal(parsed.description, event.description)
  assert.equal(parsed.category, 'trip')
  assert.equal(parsed.endTime, '2026-03-29T01:30:00.000Z')
  assert.deepEqual(newCalendarEvents([parsed], [event]), [])
  assert.deepEqual(newCalendarEvents([parsed, parsed], []), [parsed])
  const google = new URL(generateGoogleCalendarUrl(event))
  assert.equal(google.searchParams.get('dates'), '20260329T003000Z/20260329T013000Z')
  const outlook = new URL(generateOutlookCalendarUrl(event))
  assert.equal(outlook.searchParams.get('enddt'), '2026-03-29T01:30:00.500Z')
})

test('only public calendar links offer webcal and emulator links stay local', () => {
  const local = getCalendarFeedUrls('fixture', 'http://127.0.0.1:3000')
  assert.equal(local.webcalUrl, undefined)
  assert.equal(local.url, 'http://127.0.0.1:3000/api/calendar/feed?token=fixture')
  assert.deepEqual(getCalendarFeedUrls('fixture'), {
    url: 'https://duonestapp.pl/api/calendar/feed?token=fixture',
    webcalUrl: 'webcal://duonestapp.pl/api/calendar/feed?token=fixture'
  })
})
