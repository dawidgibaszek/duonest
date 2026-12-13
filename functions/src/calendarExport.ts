export type CalendarExportEvent = {
  id: string
  title?: string | null
  description?: string | null
  location?: string | null
  start_time: string
  end_time?: string | null
  created_at?: string
  updated_at?: string
  categoryLabel?: string
}

const HOUR = 60 * 60 * 1000

export function calendarEnd(start: string, end?: string | null): Date {
  const startTime = Date.parse(start)
  const endTime = end ? Date.parse(end) : NaN
  return new Date(Math.floor(endTime / 1000) > Math.floor(startTime / 1000) ? endTime : startTime + HOUR)
}

function dateProperty(date: Date) {
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return null
  return date.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
}

function escapeText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,')
}

// Fold at 75 UTF-8 bytes, including the space on continuation lines.
function foldLine(line: string) {
  let folded = ''
  let bytes = 0
  for (const char of line) {
    const point = char.codePointAt(0)!
    const length = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
    if (bytes + length > 75) {
      folded += '\r\n '
      bytes = 1
    }
    folded += char
    bytes += length
  }
  return folded
}

export function serializeCalendar(events: CalendarExportEvent[], calendarName: string): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DuoNest//Wspólny Terminarz//PL',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(calendarName || 'DuoNest')}`
  ]
  const now = dateProperty(new Date())
  for (const event of events) {
    const start = dateProperty(new Date(event.start_time))
    if (!start) continue
    const end = dateProperty(calendarEnd(event.start_time, event.end_time))
    const created = event.created_at && dateProperty(new Date(event.created_at))
    const modified = event.updated_at && dateProperty(new Date(event.updated_at))
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeText(event.id)}@duonestapp.pl`,
      `DTSTAMP:${modified || created || now}`
    )
    if (created) lines.push(`CREATED:${created}`)
    if (modified) lines.push(`LAST-MODIFIED:${modified}`)
    lines.push(`DTSTART:${start}`)
    if (end) lines.push(`DTEND:${end}`)
    lines.push(
      `SUMMARY:${escapeText(event.title || 'Wydarzenie')}`,
      `DESCRIPTION:${escapeText(event.description || '')}`,
      `LOCATION:${escapeText(event.location || '')}`
    )
    if (event.categoryLabel) lines.push(`CATEGORIES:${escapeText(event.categoryLabel)}`)
    lines.push('END:VEVENT')
  }
  return [...lines.map(foldLine), 'END:VCALENDAR', ''].join('\r\n')
}
