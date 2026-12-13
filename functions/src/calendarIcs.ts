import { createHash } from 'node:crypto'
import { readCalendar } from './calendarReader'

export type CalendarOccurrence = {
  id: string
  title: string
  start: string
  end: string
  location: string
  dates?: { from: string; until: string }
}

function label(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100)
}

export function parseCalendarFeed(text: string, now: Date): CalendarOccurrence[] {
  return readCalendar(text, now, { floatingZone: 'Europe/Warsaw' }).map(({ key, title, location, start, end, dates }) => ({
    id: createHash('sha256').update(key).digest('hex').slice(0, 32),
    title: label(title) || 'Zajęcia',
    location: label(location),
    start,
    end,
    ...(dates && { dates })
  })).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
}
