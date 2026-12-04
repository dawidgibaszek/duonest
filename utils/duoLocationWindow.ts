export function locationExpiry(value: unknown): number | undefined {
  const timestamp = typeof value === 'object' && value !== null && 'toMillis' in value && typeof value.toMillis === 'function'
    ? value.toMillis() : value
  return typeof timestamp === 'number' && Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : undefined
}

export function visibleLocation<T extends { expires_at: number }>(position: T | null, now: number): T | null {
  return position && position.expires_at > now ? position : null
}
