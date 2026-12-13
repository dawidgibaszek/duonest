import { readCalendar } from '../functions/src/calendarReader'
import { getCategoryLabelPl, inferCategoryFromText, type ParsedIcsEvent } from './calendarSync'

const categories = ['date', 'trip', 'home', 'anniversary', 'work', 'other'] as const
const categoryFromLabel = new Map(
  categories.flatMap(category => [[category, category], [getCategoryLabelPl(category).toLowerCase(), category]] as const)
)

const localMidnight = (day: string) => new Date(day + 'T00:00:00').toISOString()

export function parseIcsContent(text: string, now = new Date()): ParsedIcsEvent[] {
  const floatingZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  return readCalendar(text, now, { floatingZone, includeDistantOneOffs: true, includeDetails: true }).map(event => {
    const title = event.title || 'Nowe wydarzenie'
    const description = event.description || undefined
    const category = event.categories?.map(value => categoryFromLabel.get(value.toLowerCase())).find(Boolean) ??
      inferCategoryFromText([title, description, ...(event.categories ?? [])].join(' '))
    return {
      title,
      startTime: event.dates ? localMidnight(event.dates.from) : event.start,
      endTime: event.dates ? localMidnight(event.dates.until) : event.end === event.start ? undefined : event.end,
      description,
      location: event.location || undefined,
      category
    }
  })
}
