export type LocationPeriod = 'day' | 'week' | 'month'

export function locationPeriodBounds(day: string, period: LocationPeriod) {
  const start = new Date(`${day}T00:00:00`)
  if (period === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7)
  if (period === 'month') start.setDate(1)
  const end = new Date(start)
  if (period === 'month') end.setMonth(end.getMonth() + 1)
  else end.setDate(end.getDate() + (period === 'week' ? 7 : 1))
  return { from: start.getTime(), to: end.getTime() }
}

interface ActivitySegment { activity: string; distanceMeters: number }
interface SummaryTrip {
  tripId: string
  startedAt: number
  endedAt: number
  distanceMeters: number
  gapSeconds?: number
  segments: ActivitySegment[]
}

export function summarizeLocationTrips(trips: readonly SummaryTrip[], from: number, to: number) {
  const days = new Map<number, number>()
  const activities = new Map<string, number>()
  const seen = new Set<string>()
  let distanceMeters = 0
  let durationSeconds = 0
  let gapSeconds = 0
  let longestMeters = 0
  let measuredTrips = 0
  for (const trip of trips) {
    if (trip.startedAt < from || trip.startedAt >= to || seen.has(trip.tripId)) continue
    seen.add(trip.tripId)
    distanceMeters += trip.distanceMeters
    durationSeconds += (trip.endedAt - trip.startedAt) / 1000
    gapSeconds += trip.gapSeconds ?? 0
    if (trip.distanceMeters <= 0) continue
    measuredTrips++
    longestMeters = Math.max(longestMeters, trip.distanceMeters)
    const date = new Date(trip.startedAt)
    date.setHours(0, 0, 0, 0)
    const day = date.getTime()
    days.set(day, (days.get(day) ?? 0) + trip.distanceMeters)
    for (const segment of trip.segments) {
      if (segment.distanceMeters <= 0) continue
      activities.set(segment.activity, (activities.get(segment.activity) ?? 0) + segment.distanceMeters)
    }
  }
  return {
    distanceMeters, durationSeconds, gapSeconds, longestMeters, count: seen.size,
    averageMeters: measuredTrips ? distanceMeters / measuredTrips : undefined,
    days: [...days].sort(([a], [b]) => a - b),
    activities: [...activities].sort((a, b) => b[1] - a[1])
  }
}
