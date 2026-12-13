import ICAL from 'ical.js'
import { RRuleTemporal } from 'rrule-temporal'
import { Temporal } from 'temporal-polyfill'

type CalendarOccurrence = {
  key: string
  title: string
  start: string
  end: string
  location: string
  description?: string
  categories?: string[]
  dates?: { from: string; until: string }
}

type ReadOptions = {
  floatingZone: string
  includeDistantOneOffs?: boolean
  includeDetails?: boolean
}

type Component = InstanceType<typeof ICAL.Component>
type Property = InstanceType<typeof ICAL.Property>
type Zoned = Temporal.ZonedDateTime
type ResolveZone = (zone: string) => string
const DAY = 86_400_000
const MAX_EVENTS = 600
const MAX_FILE_BYTES = 2 * 1024 * 1024
// Windows calendar IDs for the Central European zones, as mapped by Unicode CLDR.
const outlookZones = new Map([
  ['central european standard time', 'Europe/Warsaw'],
  ['central europe standard time', 'Europe/Budapest'],
  ['w. europe standard time', 'Europe/Berlin']
])

function field(event: Component, name: string) {
  return String(event.getFirstPropertyValue(name) ?? '').trim()
}

// Use raw jCal values: a floating date-time must never inherit the server's time zone.
function dates(property: Property, zone: string, resolveZone: ResolveZone): Zoned[] {
  const [, params, type, ...values] = property.toJSON()
  if (!['date', 'date-time'].includes(type) || values.length > 1000) throw new Error()
  return values.map((value: unknown) => {
    if (typeof value !== 'string') throw new Error()
    if (value.endsWith('Z')) return Temporal.Instant.from(value).toZonedDateTimeISO('UTC')
    return Temporal.PlainDateTime.from(value).toZonedDateTime(resolveZone(params.tzid || zone))
  })
}

function date(event: Component, name: string, zone: string, resolveZone: ResolveZone) {
  const property = event.getFirstProperty(name)
  return property ? dates(property, zone, resolveZone)[0] : null
}

function eventDuration(event: Component, start: Zoned, resolveZone: ResolveZone, fallback?: Temporal.Duration) {
  const end = date(event, 'dtend', start.timeZoneId, resolveZone)
  const duration = field(event, 'duration')
  const allDay = event.getFirstProperty('dtstart')?.type === 'date'
  if (end && duration) throw new Error()
  if (end) return start.until(end, { largestUnit: allDay ? 'day' : 'hour' })
  if (duration) return Temporal.Duration.from(duration)
  return fallback ?? Temporal.Duration.from({ days: allDay ? 1 : 0 })
}

function revisions(calendar: Component, zone: string, resolveZone: ResolveZone) {
  const groups = new Map<string, Map<string, Component>>()
  for (const event of calendar.getAllSubcomponents('vevent')) {
    const uid = field(event, 'uid')
    if (!uid || uid.length > 1024) throw new Error()
    const key = date(event, 'recurrence-id', zone, resolveZone)?.toInstant().toString() ?? ''
    const series = groups.get(uid) ?? new Map<string, Component>()
    const prev = series.get(key)
    if (!prev || Number(field(event, 'sequence')) >= Number(field(prev, 'sequence'))) series.set(key, event)
    groups.set(uid, series)
  }
  return groups
}

function readFeed(text: string, now: Date, options: ReadOptions) {
  if (text.length > MAX_FILE_BYTES || new TextEncoder().encode(text).length > MAX_FILE_BYTES ||
      !Number.isFinite(now.getTime())) throw new Error()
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
  const zone = field(calendar, 'x-wr-timezone') || options.floatingZone
  const aliases = new Map(calendar.getAllSubcomponents('vtimezone')
    .map(component => [field(component, 'tzid'), field(component, 'x-lic-location')] as const))
  const resolveZone = (id: string) => aliases.get(id) || outlookZones.get(id.toLowerCase()) ||
    id.replace(/^\/[^/]+\/Tzfile\//i, '')
  const from = now.getTime() - 7 * DAY
  const to = now.getTime() + 120 * DAY
  const result = new Map<string, CalendarOccurrence>()
  const cancelled = (event: Component) => field(event, 'status').toUpperCase() === 'CANCELLED'

  for (const [uid, series] of revisions(calendar, zone, resolveZone)) {
    const master = series.get('')
    if (master && cancelled(master)) continue
    const start = master ? date(master, 'dtstart', zone, resolveZone) : null
    if (master && !start) throw new Error()
    const duration = master && start ? eventDuration(master, start, resolveZone) : undefined
    const recurring = master?.hasProperty('rrule') || master?.hasProperty('rdate') || !master

    function add(event: Component, when: Zoned, original: string) {
      const length = event === master && duration ? duration : eventDuration(event, when, resolveZone, duration)
      if (length.sign < 0) throw new Error()
      const end = when.add(length)
      if ((!options.includeDistantOneOffs || recurring) &&
          (when.epochMilliseconds >= to || end.epochMilliseconds < from)) return
      const key = JSON.stringify([uid, recurring ? original : ''])
      const source = (name: string) => event.hasProperty(name) ? event : master
      const value = (name: string) => {
        const component = source(name)
        return component ? field(component, name) : ''
      }
      // DATE values describe civil days, independent of the viewer's time zone.
      const allDay = event.getFirstProperty('dtstart')?.type === 'date'
      result.set(key, {
        key, title: value('summary'), location: value('location'),
        ...(options.includeDetails && {
          description: value('description'),
          categories: source('categories')?.getAllProperties('categories')
            .flatMap(property => property.getValues().map(value => String(value).trim())) ?? []
        }),
        ...(allDay && { dates: { from: when.toPlainDate().toString(), until: end.toPlainDate().toString() } }),
        start: new Date(when.epochMilliseconds).toISOString(), end: new Date(end.epochMilliseconds).toISOString()
      })
      if (result.size > MAX_EVENTS) throw new Error()
    }

    // Include moved instances even when their original date lies outside the window.
    for (const [original, override] of series) {
      if (!original || cancelled(override)) continue
      const when = date(override, 'dtstart', start?.timeZoneId || zone, resolveZone)
      if (!when) throw new Error()
      add(override, when, original)
    }
    if (!master || !start || !duration) continue
    const extras = (name: string) => master.getAllProperties(name)
      .flatMap(property => dates(property, start.timeZoneId, resolveZone))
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
        allDay: master.getFirstProperty('dtstart')?.type === 'date',
        maxIterations: 4000, maxCandidateEvaluations: 5000, cache: false
      })
      const lookback = start.add(duration).epochMilliseconds - start.epochMilliseconds
      recurrence.between(new Date(from - lookback - DAY), new Date(to), true).forEach(include)
    }
  }
  return [...result.values()].sort((a, b) => a.start.localeCompare(b.start))
}

export function readCalendar(text: string, now: Date, options: ReadOptions): CalendarOccurrence[] {
  try {
    return readFeed(text, now, options)
  } catch {
    // Library errors can contain private fields from the source calendar.
    throw new Error('Nie udało się odczytać kalendarza iCalendar.')
  }
}
