import { readCalendar } from './calendarReader'
import { sha256Hex } from './sha256'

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
    id: sha256Hex(key).slice(0, 32),
    title: label(title) || 'Zajęcia',
    location: label(location),
    start,
    end,
    ...(dates && { dates })
  })).sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
}
