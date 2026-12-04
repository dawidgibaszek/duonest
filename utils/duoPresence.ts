export const PRESENCE_RENEW_MS = 30_000
export const PRESENCE_TTL_MS = 90_000
export const PRESENCE_SESSION_PREFIX = 'r_'

export function readPartnerPresence(sessions: Record<string, { updated_at: number }>, serverNow: number, profileHeartbeat: number) {
  const heartbeat = Number.isFinite(profileHeartbeat) && profileHeartbeat <= serverNow + 5000
    ? Math.max(0, profileHeartbeat)
    : 0
  let lastActiveAt = heartbeat
  let expiresAt = 0
  for (const [id, session] of Object.entries(sessions)) {
    const updatedAt = session?.updated_at
    if (!Number.isFinite(updatedAt) || updatedAt <= 0 || updatedAt > serverNow + 5000) continue
    lastActiveAt = Math.max(lastActiveAt, updatedAt)
    // Older clients renew the profile heartbeat, but only write the RTDB session on connect.
    const activityAt = id.startsWith(PRESENCE_SESSION_PREFIX) ? updatedAt : Math.max(updatedAt, heartbeat)
    expiresAt = Math.max(expiresAt, activityAt + PRESENCE_TTL_MS)
  }
  return { lastActiveAt, expiresAt }
}
