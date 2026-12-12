export function nonnegativePoints(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(0, value) : 0
}

export function availableRewardPoints(earned: unknown, spent: unknown): number {
  return Math.max(0, nonnegativePoints(earned) - nonnegativePoints(spent))
}

export function milestonePointCost(target: unknown): number {
  if (typeof target !== 'number' || target < 10) return 0
  // An older goal may have a fractional target. It already required the next whole point.
  return nonnegativePoints(Math.ceil(target))
}
