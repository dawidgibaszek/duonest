import type { EventItem } from '../types/duo'

export const planCategories = [
  { value: 'date', label: 'Randka', tone: 'rose' },
  { value: 'trip', label: 'Wyjazd', tone: 'sky' },
  { value: 'home', label: 'Dom', tone: 'mint' },
  { value: 'anniversary', label: 'Rocznica', tone: 'lilac' },
  { value: 'work', label: 'Wizyty i praca', tone: 'honey' },
  { value: 'other', label: 'Inne', tone: 'periwinkle' }
] as const

const pad = (value: number) => String(value).padStart(2, '0')
export const calendarDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
export const calendarTime = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`
export const clockMinutes = (date: Date) => date.getHours() * 60 + date.getMinutes()

// Lay out one civil day. Adjacent events can share a column, overlapping
// events split the available width until the whole overlapping group ends.
export function dayTimeline<T extends { start: Date; end: Date | null; allDay: boolean }>(items: T[], day: string) {
  const slots = items.filter(item => !item.allDay).map(item => {
    const from = calendarDay(item.start) < day ? 0 : clockMinutes(item.start)
    const until = !item.end ? from + 60 : calendarDay(item.end) > day ? 1440 : clockMinutes(item.end)
    return { item, from, until: Math.min(1440, Math.max(until, from + 30)), column: 0, columns: 1 }
  }).sort((a, b) => a.from - b.from || b.until - a.until)
  let first = 0
  let groupEnd = 0
  const ends: number[] = []
  function finish(index: number) {
    for (let i = first; i < index; i++) slots[i].columns = ends.length
    first = index
    ends.length = 0
  }
  slots.forEach((slot, index) => {
    if (slot.from >= groupEnd) finish(index)
    const free = ends.findIndex(end => end <= slot.from)
    slot.column = free < 0 ? ends.length : free
    ends[slot.column] = slot.until
    groupEnd = Math.max(groupEnd, slot.until)
  })
  finish(slots.length)
  return slots
}

// Anchor navigation at local noon. Calendar days need not be exactly 24 hours.
export const dayAtNoon = (day: string) => new Date(`${day}T12:00:00`)

export function shiftDay(day: string, days: number) {
  const date = dayAtNoon(day)
  date.setDate(date.getDate() + days)
  return calendarDay(date)
}

export function shiftMonth(day: string, months: number) {
  const date = dayAtNoon(day)
  const target = new Date(date.getFullYear(), date.getMonth() + months + 1, 0, 12)
  target.setDate(Math.min(date.getDate(), target.getDate()))
  return calendarDay(target)
}

export function calendarDays(day: string, week: boolean) {
  const date = dayAtNoon(day)
  if (!week) date.setDate(1)
  const offset = (date.getDay() + 6) % 7
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  const length = week ? 7 : Math.ceil((offset + last) / 7) * 7
  const first = calendarDay(date)
  return Array.from({ length }, (_, i) => shiftDay(first, i - offset))
}

// Each Monday starts a fresh set of rows. Reserve a row across the entire
// visible part of a plan so overlapping trips never cover each other.
export function calendarBars<T extends { first: string; last: string }>(days: string[], plans: T[], limit: number) {
  const cells = days.map(() => ({
    bars: [] as { plan: T; row: number; span: number }[],
    hidden: 0
  }))
  for (let week = 0; week < days.length; week += 7) {
    const sunday = week + 6
    const rows = Array.from({ length: limit }, () => week - 1)
    for (const plan of plans) {
      if (plan.last < days[week] || plan.first > days[sunday]) continue
      const start = plan.first <= days[week] ? week : days.indexOf(plan.first, week)
      const end = plan.last >= days[sunday] ? sunday : days.indexOf(plan.last, start)
      // A busy first day must not hide a trip on later, quieter days.
      const visibleStart = Math.max(start, Math.min(...rows) + 1)
      for (let i = start; i < visibleStart && i <= end; i++) cells[i].hidden++
      if (visibleStart > end) continue
      const row = rows.findIndex(last => last < visibleStart)
      rows[row] = end
      cells[visibleStart].bars.push({ plan, row, span: end - visibleStart + 1 })
    }
  }
  return cells
}

export function localPlanDate(day: string, time: string, original?: Date | null) {
  if (original && calendarDay(original) === day && calendarTime(original) === time) return original
  const date = new Date(`${day}T${time}:00`)
  // Reject invalid input and wall times skipped by a daylight-saving transition.
  return calendarDay(date) === day && calendarTime(date) === time ? date : null
}

export function planRange(event: Pick<EventItem, 'start_time' | 'end_time'>) {
  const start = new Date(event.start_time)
  if (!Number.isFinite(start.getTime())) return null
  const end = event.end_time ? new Date(event.end_time) : null
  const until = end && end > start ? end : null
  return {
    start, end: until, first: calendarDay(start),
    last: calendarDay(until ? new Date(until.getTime() - 1) : start)
  }
}
