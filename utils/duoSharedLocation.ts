export const sharedFixLifetime = 15 * 60_000

export function readSharedFix(value: unknown, expiresAt: number, now: number) {
  if (!value || typeof value !== 'object') return null
  const { latitude, longitude, accuracy, capturedAt } = value as Record<string, unknown>
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
    typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
    typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 10_000 ||
    typeof capturedAt !== 'number' || !Number.isSafeInteger(capturedAt) || capturedAt > now + 30_000 ||
    !Number.isSafeInteger(expiresAt)) return null
  const expires = Math.min(expiresAt, capturedAt + sharedFixLifetime)
  return expires > now ? { latitude, longitude, accuracy, captured_at: capturedAt, expires_at: expires } : null
}
