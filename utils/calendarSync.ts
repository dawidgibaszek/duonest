import { calendarEnd, serializeCalendar } from '../functions/src/calendarExport'
import type { EventItem } from '~/types/duo'

export interface ParsedIcsEvent {
  title: string
  startTime: string
  endTime?: string
  description?: string
  location?: string
  category: EventItem['category']
}

function formatIcsUtc(date: Date) {
  return date.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
}

/**
 * Map category key to Polish category name
 */
export function getCategoryLabelPl(category: EventItem['category']): string {
  switch (category) {
    case 'date':
      return 'Randka'
    case 'trip':
      return 'Wyjazd / Wycieczka'
    case 'home':
      return 'Wspólny Dom'
    case 'anniversary':
      return 'Rocznica / Święto'
    case 'work':
      return 'Praca / Obowiązki'
    default:
      return 'Wspólny plan'
  }
}

/**
 * Guess category from event text and title
 */
export function inferCategoryFromText(text: string): EventItem['category'] {
  const lower = text.toLowerCase()
  if (lower.includes('randk') || lower.includes('kolacj') || lower.includes('kino') || lower.includes('teatr') || lower.includes('spacer') || lower.includes('film')) {
    return 'date'
  }
  if (lower.includes('wyjazd') || lower.includes('lot') || lower.includes('urlop') || lower.includes('wakacj') || lower.includes('hotel') || lower.includes('pociag') || lower.includes('podroz')) {
    return 'trip'
  }
  if (lower.includes('rocznic') || lower.includes('urodzin') || lower.includes('imienin') || lower.includes('swieto') || lower.includes('jubileusz')) {
    return 'anniversary'
  }
  if (lower.includes('dom') || lower.includes('zakup') || lower.includes('sprzatan') || lower.includes('remont') || lower.includes('gotowan') || lower.includes('obiad')) {
    return 'home'
  }
  if (lower.includes('praca') || lower.includes('spotkan') || lower.includes('dyzur') || lower.includes('biur') || lower.includes('lekarz') || lower.includes('wizyt')) {
    return 'work'
  }
  return 'other'
}

export function generateIcsCalendar(events: EventItem[], calendarName = 'DuoNest - Wspólny Terminarz') {
  return serializeCalendar(events.map(event => ({
    ...event,
    categoryLabel: getCategoryLabelPl(event.category),
    description: [event.description, event.planner_name && `Organizator: ${event.planner_name} (DuoNest)`]
      .filter(Boolean).join('\n\n')
  })), calendarName)
}

/**
 * Generate single event .ics content
 */
export function generateSingleEventIcs(event: EventItem): string {
  return generateIcsCalendar([event], `DuoNest - ${event.title}`)
}

/**
 * Trigger file download for an .ics string
 */
export async function downloadIcsFile(filename: string, icsContent: string) {
  if (typeof window === 'undefined') return

  const cleanFilename = filename.endsWith('.ics') ? filename : `${filename}.ics`
  const file = new File([icsContent], cleanFilename, { type: 'text/calendar' })
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] })
    return
  }
  const url = window.URL.createObjectURL(file)

  const a = document.createElement('a')
  a.href = url
  a.download = cleanFilename
  document.body.appendChild(a)
  a.click()

  setTimeout(() => {
    document.body.removeChild(a)
    window.URL.revokeObjectURL(url)
  }, 10_000)
}

/**
 * Generate Google Calendar direct add URL
 */
export function generateGoogleCalendarUrl(event: EventItem): string {
  const dtstart = formatIcsUtc(new Date(event.start_time))
  const dtend = formatIcsUtc(calendarEnd(event.start_time, event.end_time))

  let details = event.description || ''
  if (event.planner_name) {
    details = details ? `${details}\n\nInicjator: ${event.planner_name} (DuoNest)` : `Inicjator: ${event.planner_name} (DuoNest)`
  }

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${dtstart}/${dtend}`,
    details,
    location: event.location || ''
  })

  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

/**
 * Generate Google Calendar subscription URL for a live WebCal feed
 */
export function generateGoogleCalendarSubscribeUrl(feedUrl: string): string {
  const webcalUrl = feedUrl.replace(/^https?:\/\//i, 'webcal://')
  return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
}

/**
 * Generate Microsoft Outlook direct add URL
 */
export function generateOutlookCalendarUrl(event: EventItem): string {
  const startDate = new Date(event.start_time)
  const endDate = calendarEnd(event.start_time, event.end_time)

  let body = event.description || ''
  if (event.planner_name) {
    body = body ? `${body}\n\nInicjator: ${event.planner_name} (DuoNest)` : `Inicjator: ${event.planner_name} (DuoNest)`
  }

  const params = new URLSearchParams({
    subject: event.title,
    startdt: startDate.toISOString(),
    enddt: endDate.toISOString(),
    body,
    location: event.location || ''
  })

  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`
}

/**
 * Generate Microsoft Outlook subscription URL for a live WebCal feed
 */
export function generateOutlookCalendarSubscribeUrl(feedUrl: string): string {
  const httpsUrl = feedUrl.replace(/^webcal:\/\//i, 'https://')
  return `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(httpsUrl)}`
}

// Emulator tokens only resolve on the local API. Never offer them to external providers.
export function getCalendarFeedUrls(token: string, localOrigin?: string) {
  const origin = localOrigin ? new URL(localOrigin).origin : 'https://duonestapp.pl'
  const url = new URL('/api/calendar/feed', origin)
  url.searchParams.set('token', token)
  return { url: url.href, webcalUrl: localOrigin ? undefined : url.href.replace(/^https:/, 'webcal:') }
}

export function newCalendarEvents(items: ParsedIcsEvent[], existing: EventItem[]) {
  // Match the fields as persisted by useEvents, including second precision in exported files.
  const key = (title: string, start: string, location?: string | null) =>
    JSON.stringify([title.trim().slice(0, 100), Math.floor(Date.parse(start) / 1000), location?.trim().slice(0, 100) || ''])
  const seen = new Set(existing.map(event => key(event.title, event.start_time, event.location)))
  return items.filter(item => {
    const id = key(item.title, item.startTime, item.location)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}
