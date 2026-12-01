export const MAX_TASK_POINTS = 50

export function taskRewardPoints(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 1
  return Math.min(MAX_TASK_POINTS, Math.max(1, value))
}
