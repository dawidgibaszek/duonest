interface ScheduledTask {
  is_completed?: boolean
  is_recurring?: boolean
  recurrence_interval?: string | null
  completed_at?: string | null
}

const MINUTE_MS = 60_000
const recurrenceMinutes = { daily: 1440, weekly: 7 * 1440, biweekly: 14 * 1440 }
export const MAX_CUSTOM_TASK_MINUTES = 3651 * 1440 - 1

export function customTaskMinutes(interval?: string | null): number | undefined {
  if (!interval?.startsWith('custom:')) return
  const total = Number(interval.slice('custom:'.length))
  if (Number.isFinite(total) && total >= 1 && total <= MAX_CUSTOM_TASK_MINUTES) return total
}

export function isTaskRecurrenceInterval(interval: string): boolean {
  return interval === 'monthly' || Object.hasOwn(recurrenceMinutes, interval) ||
    (/^custom:\d+$/.test(interval) && customTaskMinutes(interval) !== undefined)
}

export function nextTaskOccurrence(task: ScheduledTask): number | undefined {
  if (!task.is_completed || !task.is_recurring || !task.completed_at) return
  const completed = Date.parse(task.completed_at)
  if (!Number.isFinite(completed)) return

  if (task.recurrence_interval === 'monthly') {
    const next = new Date(completed)
    const completedDay = next.getUTCDate()
    next.setUTCDate(1)
    next.setUTCMonth(next.getUTCMonth() + 1)
    const lastDay = new Date(next.getTime())
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
    next.setUTCDate(Math.min(completedDay, lastDay.getUTCDate()))
    return next.getTime()
  }

  const interval = task.recurrence_interval
  if (interval === 'daily' || interval === 'weekly' || interval === 'biweekly') return completed + recurrenceMinutes[interval] * MINUTE_MS
  const custom = customTaskMinutes(interval)
  if (custom !== undefined) return completed + custom * MINUTE_MS
}

export function isTaskPending(task: ScheduledTask, now: number): boolean {
  return !task.is_completed || (nextTaskOccurrence(task) ?? Infinity) <= now
}
