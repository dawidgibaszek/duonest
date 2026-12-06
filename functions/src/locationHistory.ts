import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { FieldPath, Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import { DuoDataError, documentId, requirePartnership } from './partnershipAccess'
import { isNativeVersionAllowed } from './clientAccess'
import { locationE2eeOnly, locationHistoryFeatureEnabled } from './locationSecurity'
import { parseSharedEnvelope, prepareAutomaticTripShare, removeCurrentSharedTrip, stopLocationTripSharing } from './locationSharing'

const day = 86_400_000
const leaseDuration = 7 * day
const pageSize = 25
const tripIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
const consentRef = (db: Firestore, uid: string) => db.collection('location_history_consents').doc(uid)
const tripsRef = (db: Firestore, uid: string) => consentRef(db, uid).collection('location_history_trips')
const stopped = { tokenHash: null, expiresAt: 0 }
const invalidSession = () => new DuoDataError(401, 'location_history_session_invalid')
const invalidRequest = () => new DuoDataError(400, 'location_history_request_invalid')
const unavailable = () => new DuoDataError(403, 'location_history_unavailable')

type NativeClient = { platform: 'ios' | 'android'; version: string; build: string }

function isBase64Url(value: unknown, minBytes: number, maxBytes = minBytes): value is string {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes * 4 / 3) || !/^[\w-]+$/.test(value)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length >= minBytes && bytes.length <= maxBytes && bytes.toString('base64url') === value
}

function exactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export function parseEncryptedTrip(body: unknown) {
  if ((!exactKeys(body, ['version', 'tripId', 'owner']) && !exactKeys(body, ['version', 'tripId', 'owner', 'partner'])) || body.version !== 2 ||
    !exactKeys(body.owner, ['keyId', 'nonce', 'ciphertext'])) throw invalidRequest()
  const { keyId, nonce, ciphertext } = body.owner
  if (!isBase64Url(keyId, 16) || !isBase64Url(nonce, 12) || !isBase64Url(ciphertext, 32, 120 * 1024)) throw invalidRequest()
  const parsed = { tripId: tripId(body.tripId), owner: { keyId, nonce, ciphertext } }
  return Object.hasOwn(body, 'partner') ? { ...parsed, partner: parseSharedEnvelope(body.partner, 'trip') } : parsed
}

export function stopHistoryForPair(db: Firestore, tx: Transaction, uid: string) {
  tx.set(consentRef(db, uid), stopped, { merge: true })
}

async function enabled(db: Firestore, tx?: Transaction) {
  return locationHistoryFeatureEnabled() && await locationE2eeOnly(db, tx)
}

async function canStart(client?: NativeClient) {
  return process.env.FUNCTIONS_EMULATOR === 'true' || (
    process.env.DUO_APP_CHECK_ENFORCE === 'true' && !!client &&
    await isNativeVersionAllowed(client.platform, client.version, client.build)
  )
}

function status(data: DocumentData | undefined, now: number, available: boolean) {
  const recording = available && typeof data?.tokenHash === 'string' && data.expiresAt > now
  return { available, recording, hasHistory: typeof data?.ownerKeyId === 'string', shareHistory: false, shareSpeed: false,
    retentionDays: data?.retentionDays ?? 30, expiresAt: recording ? data.expiresAt : 0 }
}

function authHeader(header: string) {
  const match = /^Bearer ([^:\s/\\]{1,128}):([\w-]{43})$/.exec(header)
  if (!match) throw invalidSession()
  return { uid: documentId(match[1]), tokenHash: digest(match[2]) }
}

function matches(data: DocumentData | undefined, hash: string): data is DocumentData {
  return typeof data?.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(data.tokenHash)
    && timingSafeEqual(Buffer.from(data.tokenHash, 'hex'), Buffer.from(hash, 'hex'))
}

async function activeAccount(auth: Auth, uid: string, authenticatedAt: number) {
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  })
  return !!user && !user.disabled && Number.isFinite(authenticatedAt) &&
    (Date.parse(user.tokensValidAfterTime ?? '') || 0) <= authenticatedAt
}

export async function revokeHistoryDevice(db: Firestore, header: string) {
  const { uid, tokenHash } = authHeader(header)
  await db.runTransaction(async tx => {
    if (matches((await tx.get(consentRef(db, uid))).data(), tokenHash)) stopHistoryForPair(db, tx, uid)
  })
}

export async function uploadLocationHistory(db: Firestore, auth: Auth, header: string, body: unknown) {
  const { uid, tokenHash } = authHeader(header)
  if (!await enabled(db)) throw unavailable()
  const ref = consentRef(db, uid)
  const initial = (await ref.get()).data()
  if (!matches(initial, tokenHash) || initial.expiresAt <= Date.now() ||
    !await canStart(initial.client) || !await activeAccount(auth, uid, initial.authenticatedAt)) throw invalidSession()
  const parsed = parseEncryptedTrip(body)
  const { tripId, owner } = parsed
  return db.runTransaction(async tx => {
    if (!await enabled(db, tx)) throw unavailable()
    const data = (await tx.get(ref)).data()
    const now = Date.now()
    if (!matches(data, tokenHash) || data.expiresAt <= now || data.ownerKeyId !== owner.keyId) throw invalidSession()
    const { partnershipId } = await requirePartnership(tx, db, uid)
    if (data.partnershipId !== partnershipId) throw invalidSession()
    const trip = tripsRef(db, uid).doc(tripId)
    if ((await tx.get(trip)).exists) return { accepted: true }
    const window = Math.floor(now / day)
    const count = data.uploadDay === window ? data.uploadCount : 0
    if (count >= 96) throw new DuoDataError(429, 'location_history_upload_limit')
    const expiresAt = now + data.retentionDays * day
    const stagePartnerPacket = 'partner' in parsed && parsed.partner
      ? await prepareAutomaticTripShare(db, tx, uid, partnershipId, tripId, parsed.partner, expiresAt, now)
      : null
    tx.update(ref, { uploadDay: window, uploadCount: count + 1 })
    tx.create(trip, {
      schemaVersion: 2, owner, receivedAt: now,
      expiresAt: Timestamp.fromMillis(expiresAt)
    })
    stagePartnerPacket?.()
    return { accepted: true }
  })
}

function tripId(value: unknown): string {
  if (typeof value !== 'string' || !tripIdPattern.test(value)) throw invalidRequest()
  return value
}

function time(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) throw invalidRequest()
  return value
}

function visible(data: DocumentData | undefined, now: number, cutoff: number): data is DocumentData {
  return data?.schemaVersion === 2 && data.receivedAt >= cutoff && data.expiresAt.toMillis() > now
}

function ciphertextTrip(id: string, data: DocumentData) {
  return { tripId: id, owner: data.owner, receivedAt: data.receivedAt }
}

async function readHistory(db: Firestore, tx: Transaction, uid: string, body: Record<string, unknown>, now: number, cutoff: number) {
  if (body.owner !== 'self') throw new DuoDataError(403, 'location_history_not_shared')
  const trips = tripsRef(db, uid)
  if (body.action === 'detail') {
    const id = tripId(body.tripId)
    const data = (await tx.get(trips.doc(id))).data()
    if (!visible(data, now, cutoff)) throw new DuoDataError(404, 'location_history_trip_missing')
    return { trip: ciphertextTrip(id, data) }
  }
  const from = time(body.from)
  const to = time(body.to)
  if (from >= to || to - from > 100 * day || to > now + 8 * day) throw invalidRequest()
  let query = trips.where('receivedAt', '>=', Math.max(cutoff, from)).where('receivedAt', '<', to)
    .orderBy('receivedAt', 'desc').orderBy(FieldPath.documentId(), 'desc')
  if (body.cursor != null) {
    if (typeof body.cursor !== 'string' || body.cursor.length > 54) throw invalidRequest()
    const [receivedAt, id, extra] = body.cursor.split(':')
    if (!receivedAt || extra !== undefined) throw invalidRequest()
    query = query.startAfter(time(Number(receivedAt)), tripId(id))
  }
  const snapshots = await tx.get(query.limit(pageSize))
  const last = snapshots.docs.at(-1)
  return {
    trips: snapshots.docs.flatMap(doc => {
      const data = doc.data()
      return visible(data, now, cutoff) ? [ciphertextTrip(doc.id, data)] : []
    }),
    nextCursor: last && snapshots.size === pageSize ? `${last.get('receivedAt')}:${last.id}` : null
  }
}

export async function manageLocationHistory(
  db: Firestore, uid: string, authenticatedAt: number, body: Record<string, unknown>, client?: NativeClient
) {
  const ref = consentRef(db, uid)
  const trips = tripsRef(db, uid)
  const nativeAllowed = body.action !== 'start' || await canStart(client)
  const result = await db.runTransaction(async tx => {
    const now = Date.now()
    const data = (await tx.get(ref)).data()
    const cutoff = Math.max(data?.retentionCutoff ?? 0, now - (data?.retentionDays ?? 30) * day)
    if (body.action === 'list' || body.action === 'detail') return readHistory(db, tx, uid, body, now, cutoff)
    if (body.action === 'delete') {
      const id = tripId(body.tripId)
      const doc = await tx.get(trips.doc(id))
      await removeCurrentSharedTrip(db, tx, uid, id)
      if (doc.exists && doc.get('schemaVersion') === 2) {
        // Keep only an expiring tombstone so a queued retry cannot restore deleted ciphertext.
        tx.set(doc.ref, { expiresAt: Timestamp.fromMillis(now + leaseDuration) })
      }
      return { ok: true }
    }
    if (body.action === 'deleteAll') {
      await stopLocationTripSharing(db, tx, uid)
      tx.set(ref, { ...stopped, retentionCutoff: Math.max(cutoff, now + 1) }, { merge: true })
      return { ok: true }
    }

    const pair = await requirePartnership(tx, db, uid).catch(error => {
      if (error instanceof DuoDataError && error.status === 403) return null
      throw error
    })
    const available = !!pair && await enabled(db, tx)
    const current = data?.partnershipId === pair?.partnershipId ? data : { ...data, ...stopped }
    switch (body.action) {
      case 'status':
        return status(current, now, available)
      case 'stop':
        stopHistoryForPair(db, tx, uid)
        return status({ ...current, ...stopped }, now, available)
      case 'start': {
        if (!available || !pair || !nativeAllowed) throw unavailable()
        if (!isBase64Url(body.ownerKeyId, 16)) throw invalidRequest()
        const token = randomBytes(32).toString('base64url')
        const next = {
          ...current, partnershipId: pair.partnershipId, authenticatedAt, ownerKeyId: body.ownerKeyId,
          expiresAt: now + leaseDuration, tokenHash: digest(token), client: client ?? null,
          retentionDays: current?.retentionDays ?? 30
        }
        tx.set(ref, next)
        return { ...status(next, now, true), token }
      }
      case 'privacy': {
        const { retentionDays, shareHistory, shareSpeed } = body
        if (typeof retentionDays !== 'number' || ![7, 30, 90].includes(retentionDays) ||
          shareHistory !== false || shareSpeed !== false) throw invalidRequest()
        const next = { ...current, retentionDays,
          retentionCutoff: Math.max(cutoff, now - retentionDays * day) }
        tx.set(ref, next)
        return status(next, now, available)
      }
      default:
        throw invalidRequest()
    }
  })
  if (body.action === 'privacy' || body.action === 'deleteAll') await shortenStoredRetention(db, uid)
  return result
}

async function shortenStoredRetention(db: Firestore, uid: string) {
  const ref = consentRef(db, uid)
  const trips = tripsRef(db, uid)
  let cursor: { receivedAt: number; id: string } | undefined
  for (;;) {
    const next = await db.runTransaction(async tx => {
      const last = cursor
      const data = (await tx.get(ref)).data()
      const retention = (data?.retentionDays ?? 30) * day
      let query = trips.select('receivedAt', 'expiresAt').orderBy('receivedAt').orderBy(FieldPath.documentId()).limit(200)
      if (last) query = query.startAfter(last.receivedAt, last.id)
      const snapshots = await tx.get(query)
      const now = Date.now()
      for (const doc of snapshots.docs) {
        const receivedAt = doc.get('receivedAt')
        const expiry = receivedAt < (data?.retentionCutoff ?? 0) ? now : receivedAt + retention
        if (expiry < doc.get('expiresAt').toMillis()) tx.update(doc.ref, { expiresAt: Timestamp.fromMillis(expiry) })
      }
      const lastDoc = snapshots.docs.at(-1)
      return lastDoc && snapshots.size === 200 ? { id: lastDoc.id, receivedAt: lastDoc.get('receivedAt') as number } : null
    })
    if (!next) return
    cursor = next
  }
}
