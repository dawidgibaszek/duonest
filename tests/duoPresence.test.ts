import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PRESENCE_TTL_MS, readPartnerPresence } from '../utils/duoPresence'

const now = 1_800_000_000_000

test('an old session is expired and retains its actual last activity', () => {
  const updatedAt = now - 86_400_000
  const presence = readPartnerPresence({ orphan: { updated_at: updatedAt } }, now, 0)
  assert.equal(presence.lastActiveAt, updatedAt)
  assert.ok(presence.expiresAt < now)
})

test('the most recently renewed device determines expiration', () => {
  const sessions = {
    r_old: { updated_at: now - PRESENCE_TTL_MS - 1 },
    r_active: { updated_at: now - 30_000 }
  }
  assert.equal(readPartnerPresence(sessions, now, 0).expiresAt, now + 60_000)
})

test('the profile heartbeat extends only an existing legacy session', () => {
  const session = { updated_at: now - 100_000 }
  const heartbeat = now - 40_000
  assert.equal(readPartnerPresence({ legacy: session }, now, heartbeat).expiresAt, heartbeat + PRESENCE_TTL_MS)
  assert.equal(readPartnerPresence({ r_modern: session }, now, heartbeat).expiresAt, session.updated_at + PRESENCE_TTL_MS)
  assert.deepEqual(readPartnerPresence({}, now, heartbeat), { lastActiveAt: heartbeat, expiresAt: 0 })
})

test('future and non-finite times cannot extend presence', () => {
  const future = now + 60_000
  assert.deepEqual(readPartnerPresence({ r_future: { updated_at: future } }, now, Number.NaN), { lastActiveAt: 0, expiresAt: 0 })
  const updatedAt = now - PRESENCE_TTL_MS
  assert.equal(readPartnerPresence({ legacy: { updated_at: updatedAt } }, now, future).expiresAt, now)
})
