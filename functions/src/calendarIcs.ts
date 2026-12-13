import { createHash } from 'node:crypto'
import ICAL from 'ical.js'
import { RRuleTemporal } from 'rrule-temporal'
import { Temporal } from 'temporal-polyfill'

export type CalendarOccurrence = {
  id: string; title: string; start: string; end: string; location: string
  dates?: { from: string; until: string }
}

type Component = InstanceType<typeof ICAL.Component>
type Property = InstanceType<typeof ICAL.Property>
type Zoned = Temporal.ZonedDateTime
const DAY = 86_400_000
const MAX_EVENTS = 600

function field(event: Component, name: string) {
  return String(event.getFirstPropertyValue(name) ?? '').trim()
}

function label(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100)
}

// Use raw jCal values: a floating date-time must never inherit the server's time zone.
function dates(property: Property, zone: string): Zoned[] {
  const [, params, type, ...values] = property.toJSON()
  if (!['date', 'date-time'].includes(type) || values.length > 1000) throw new Error()
  return values.map(value => {
    if (typeof value !== 'string') throw new Error()
    if (value.endsWith('Z')) return Temporal.Instant.from(value).toZonedDateTimeISO('UTC')
    return Temporal.PlainDateTime.from(value).toZonedDateTime(params.tzid || zone)
  })
}

function date(event: Component, name: string, zone: string) {
  const property = event.getFirstProperty(name)
  return property ? dates(property, zone)[0] : null
}

function eventDuration(event: Component, start: Zoned, fallback?: Temporal.Duration) {
  const end = date(event, 'dtend', start.timeZoneId)
  const duration = field(event, 'duration')
  const allDay = event.getFirstProperty('dtstart')?.type === 'date'
  if (end && duration) throw new Error()
  if (end) return start.until(end, { largestUnit: allDay ? 'day' : 'hour' })
  if (duration) return Temporal.Duration.from(duration)
  return fallback ?? Temporal.Duration.from({ days: allDay ? 1 : 0 })
}

function revisions(calendar: Component, zone: string) {
  const groups = new Map<string, Map<string, Component>>()
  for (const event of calendar.getAllSubcomponents('vevent')) {
    const uid = field(event, 'uid')
    if (!uid || uid.length > 1024) throw new Error()
    const key = date(event, 'recurrence-id', zone)?.toInstant().toString() ?? ''
    const series = groups.get(uid) ?? new Map<string, Component>()
    const prev = series.get(key)
    if (!prev || Number(field(event, 'sequence')) >= Number(field(prev, 'sequence'))) series.set(key, event)
    groups.set(uid, series)
  }
  return groups
}

function readFeed(text: string, now: Date) {
  if (Buffer.byteLength(text) > 2 * 1024 * 1024 || !Number.isFinite(now.getTime())) throw new Error()
  const input = text.trim().replace(/\r?\n[ \t]/g, '')
  if (!/^BEGIN:VCALENDAR\r?\n/i.test(input) || !/\nEND:VCALENDAR$/i.test(input)) throw new Error()
  // Bound work before parsing and before recurrence expansion, even for empty results.
  const lines = input.split(/\r?\n/)
  if (lines.length > 60_000 || lines.some(line => line.length > 32_768) ||
      lines.filter(line => /^BEGIN:VEVENT$/i.test(line)).length > 3000 ||
      lines.filter(line => /^RRULE[:;]/i.test(line)).length > 200) throw new Error()
  const calendar = new ICAL.Component(ICAL.parse(input))
  if (calendar.name !== 'vcalendar') throw new Error()
  if (field(calendar, 'method').toUpperCase() === 'CANCEL') return []
  const zone = field(calendar, 'x-wr-timezone') || 'Europe/Warsaw'
  const from = now.getTime() - 7 * DAY
  const to = now.getTime() + 120 * DAY
  const result = new Map<string, CalendarOccurrence>()
  const cancelled = (event: Component) => field(event, 'status').toUpperCase() === 'CANCELLED'

  for (const [uid, series] of revisions(calendar, zone)) {
    const master = series.get('')
    if (master && cancelled(master)) continue
    const start = master && date(master, 'dtstart', zone)
    if (master && !start) throw new Error()
    const duration = start && eventDuration(master, start)
    const recurring = master?.hasProperty('rrule') || master?.hasProperty('rdate') || !master

    function add(event: Component, when: Zoned, original: string) {
      const length = event === master ? duration : eventDuration(event, when, duration)
      if (length.sign < 0) throw new Error()
      const end = when.add(length)
      if (when.epochMilliseconds >= to || end.epochMilliseconds < from) return
      const id = createHash('sha256').update(JSON.stringify([uid, recurring ? original : ''])).digest('hex').slice(0, 32)
      const value = (name: string) => label(field(event, name) || (master && field(master, name)) || '')
      // DATE values describe civil days, independent of the viewer's time zone.
      const allDay = event.getFirstProperty('dtstart')?.type === 'date'
      result.set(id, {
        id, title: value('summary') || 'Zajęcia', location: value('location'),
        ...(allDay && { dates: { from: when.toPlainDate().toString(), until: end.toPlainDate().toString() } }),
        start: new Date(when.epochMilliseconds).toISOString(), end: new Date(end.epochMilliseconds).toISOString()
      })
      if (result.size > MAX_EVENTS) throw new Error()
    }

    // Include moved instances even when their original date lies outside the window.
    for (const [original, override] of series) {
      if (!original || cancelled(override)) continue
      const when = date(override, 'dtstart', start?.timeZoneId || zone)
      if (!when) throw new Error()
      add(override, when, original)
    }
    if (!master) continue
    const extras = (name: string) => master.getAllProperties(name).flatMap(p => dates(p, start.timeZoneId))
    const excluded = new Set(extras('exdate').map(d => d.toInstant().toString()))
    const include = (when: Zoned) => {
      const key = when.toInstant().toString()
      if (!series.has(key) && !excluded.has(key)) add(master, when, key)
    }
    include(start)
    extras('rdate').forEach(include)
    for (const property of master.getAllProperties('rrule')) {
      const rule = property.toICALString()
      if (rule.length > 1024 || /FREQ=(MINUTELY|SECONDLY)/i.test(rule)) throw new Error()
      const recurrence = new RRuleTemporal({
        rruleString: rule, dtstart: start, tzid: start.timeZoneId, temporal: Temporal,
        allDay: master.getFirstProperty('dtstart').type === 'date',
        maxIterations: 4000, maxCandidateEvaluations: 5000, cache: false
      })
      const lookback = start.add(duration).epochMilliseconds - start.epochMilliseconds
      recurrence.between(new Date(from - lookback - DAY), new Date(to), true).forEach(include)
    }
  }
  return [...result.values()].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
}

export function parseCalendarFeed(text: string, now: Date): CalendarOccurrence[] {
  try {
    return readFeed(text, now)
  } catch {
    // Library errors can contain private fields from the source calendar.
    throw new Error('Nie udało się odczytać kalendarza iCalendar.')
  }
}
