import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { FieldPath, FieldValue, Timestamp, type DocumentData, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import { defineBoolean } from 'firebase-functions/params'
import { DuoDataError, documentId, requirePartnership, type PartnershipAccess } from './partnershipAccess'
import { isNativeVersionAllowed } from './clientAccess'

const day = 86_400_000
const leaseDuration = 7 * day
const pageSize = 25
const locationHistoryEnabled = defineBoolean('DUO_LOCATION_HISTORY_ENABLED')
const tripIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const activities = new Set(['walking', 'running', 'cycling', 'vehicle', 'stationary', 'unknown'])
const digest = (token: string) => createHash('sha256').update(token).digest('hex')
// Keep a separate namespace so either server version can only interpret its own leases and trips.
const consentRef = (db: Firestore, uid: string) => db.collection('location_history_v3_consents').doc(uid)
const legacyConsentRef = (db: Firestore, uid: string) => db.collection('location_history_consents').doc(uid)
const tripsRef = (db: Firestore, uid: string) => consentRef(db, uid).collection('location_history_trips')
const stopped = { tokenHash: null, expiresAt: 0 }
const invalidSession = () => new DuoDataError(401, 'location_history_session_invalid')
const invalidRequest = () => new DuoDataError(400, 'location_history_request_invalid')
const unavailable = () => new DuoDataError(403, 'location_history_unavailable')
const notShared = () => new DuoDataError(403, 'location_history_not_shared')
const missingTrip = () => new DuoDataError(404, 'location_history_trip_missing')

type NativeClient = { platform: 'ios' | 'android'; version: string; build: string }

function fields(value: unknown, required: string[], optional: string[] = []): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key))
}

function tripId(value: unknown): string {
  if (typeof value !== 'string' || !tripIdPattern.test(value)) throw invalidRequest()
  return value
}

function time(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) throw invalidRequest()
  return value
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function parseLocationTrip(body: unknown, now = Date.now(), leaseExpiresAt = now) {
  if (!fields(body, ['version', 'tripId', 'payload']) || body.version !== 3 ||
      !fields(body.payload, ['version', 'tripId', 'points']) || body.payload.version !== 1) throw invalidRequest()
  const id = tripId(body.tripId)
  const { points } = body.payload
  if (body.payload.tripId !== id || !Array.isArray(points) || points.length < 3 || points.length > 1200) throw invalidRequest()
  let previous = 0
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 6) throw invalidRequest()
    const [capturedAt, latitude, longitude, accuracy, activity, confidence] = point
    const timestamp = time(capturedAt)
    if (timestamp <= previous ||
        !inRange(latitude, -90, 90) || !inRange(longitude, -180, 180) ||
        !inRange(accuracy, 0, 70) || !activities.has(activity) ||
        !inRange(confidence, 0, 1)) throw invalidRequest()
    previous = timestamp
  }
  if (previous > now + 30_000) {
    // Both native queues retry a temporary failure. A phone clock slightly ahead must not discard the trip.
    if (previous - 30_000 < leaseExpiresAt) throw new DuoDataError(503, 'location_history_clock_ahead')
    throw invalidRequest()
  }
  return { tripId: id, payload: { version: 1, tripId: id, points } }
}

export function stopHistoryForPair(db: Firestore, tx: Transaction, uid: string) {
  tx.set(consentRef(db, uid), { ...stopped, shareHistory: false, sharingPartnershipId: null }, { merge: true })
}

function enabled() {
  return locationHistoryEnabled.value() ||
    (process.env.FUNCTIONS_EMULATOR === 'true' && process.env.GCLOUD_PROJECT === 'demo-duonest')
}

async function canStart(client?: NativeClient) {
  return process.env.FUNCTIONS_EMULATOR === 'true' || (
    !!client && await isNativeVersionAllowed(client.platform, client.version, client.build)
  )
}

async function livePair(db: Firestore, tx: Transaction, uid: string) {
  try {
    const pair = await requirePartnership(tx, db, uid)
    const partnerId = pair.partnership.partner1_id === pair.profileId ? pair.partnership.partner2_id : pair.partnership.partner1_id
    if (typeof partnerId !== 'string' || !partnerId || partnerId.includes('/') || partnerId === pair.profileId) return null
    const partner = await tx.get(db.collection('profiles').doc(documentId(partnerId)))
    const partnerUid = partner.get('auth_user_id')
    if (typeof partnerUid !== 'string' || !partnerUid || partnerUid === uid ||
        partner.get('partnership_id') !== pair.partnershipId) return null
    // The pair and both profiles are already in this transaction. Verify the reverse link once.
    const member = await tx.get(db.collection('members').doc(documentId(partnerUid)))
    if (member.get('profile_id') === partnerId && member.get('partnership_id') === pair.partnershipId) {
      return { ...pair, partnerUid }
    }
  } catch (error) {
    if (!(error instanceof DuoDataError) || ![400, 403].includes(error.status)) throw error
  }
  return null
}

function sharesHistory(data: DocumentData | undefined, pair?: PartnershipAccess | null) {
  return !!pair && data?.sharingPartnershipId === pair.partnershipId && data.shareHistory === true
}

function status(data: DocumentData | undefined, now: number, pair: PartnershipAccess | null, hasLegacyHistory: boolean) {
  const available = !!pair && enabled()
  const recording = available && data?.partnershipId === pair?.partnershipId &&
    typeof data?.tokenHash === 'string' && data.expiresAt > now
  return { available, recording, hasHistory: data?.initialized === true, shareHistory: sharesHistory(data, pair), shareSpeed: false,
    retentionDays: data?.retentionDays ?? 30, expiresAt: recording ? data.expiresAt : 0,
    ...(hasLegacyHistory ? { hasLegacyHistory: true } : {}) }
}

function authHeader(header: string) {
  const match = /^Bearer ([^:\s/\\]{1,128}):([\w-]{43})$/.exec(header)
  if (!match) throw invalidSession()
  try {
    return { uid: documentId(match[1]), tokenHash: digest(match[2]) }
  } catch {
    throw invalidSession()
  }
}

function matches(data: DocumentData | undefined, hash: string): data is DocumentData {
  return typeof data?.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(data.tokenHash)
    && timingSafeEqual(Buffer.from(data.tokenHash, 'hex'), Buffer.from(hash, 'hex'))
}

async function activeAccount(auth: Auth, uid: string) {
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  })
  return user && !user.disabled ? user : null
}

export async function revokeHistoryDevice(db: Firestore, header: string) {
  const { uid, tokenHash } = authHeader(header)
  const ref = consentRef(db, uid)
  await db.runTransaction(async tx => {
    if (matches((await tx.get(ref)).data(), tokenHash)) {
      tx.update(ref, stopped)
      return
    }
    // A revocation queued before cutover still invalidates its lease if the server rolls back.
    const legacy = legacyConsentRef(db, uid)
    if (matches((await tx.get(legacy)).data(), tokenHash)) tx.update(legacy, stopped)
  })
}

export async function uploadLocationHistory(db: Firestore, auth: Auth, header: string, body: unknown) {
  const { uid, tokenHash } = authHeader(header)
  if (!enabled()) throw unavailable()
  const ref = consentRef(db, uid)
  const initial = (await ref.get()).data()
  if (!matches(initial, tokenHash) || initial.expiresAt <= Date.now() ||
      !await canStart(initial.client)) throw invalidSession()
  const account = await activeAccount(auth, uid)
  if (!account || !Number.isFinite(initial.authenticatedAt) ||
      (Date.parse(account.tokensValidAfterTime ?? '') || 0) > initial.authenticatedAt) throw invalidSession()
  const parsed = parseLocationTrip(body, Date.now(), initial.expiresAt)
  return db.runTransaction(async tx => {
    const data = (await tx.get(ref)).data()
    const now = Date.now()
    if (!matches(data, tokenHash) || data.expiresAt <= now) throw invalidSession()
    const pair = await livePair(db, tx, uid)
    if (!pair) throw unavailable()
    if (data.partnershipId !== pair.partnershipId) throw invalidSession()
    const trip = tripsRef(db, uid).doc(parsed.tripId)
    if ((await tx.get(trip)).exists) return { accepted: true }
    const window = Math.floor(now / day)
    const count = data.uploadDay === window ? data.uploadCount : 0
    if (count >= 96) throw new DuoDataError(429, 'location_history_upload_limit')
    // A replacement lease can start immediately after erasure, even in the same millisecond.
    const receivedAt = Math.max(now, data.retentionCutoff ?? 0)
    tx.update(ref, { uploadDay: window, uploadCount: count + 1 })
    tx.create(trip, {
      schemaVersion: 3, partnershipId: pair.partnershipId, shared: false, receivedAt,
      // Firestore arrays cannot directly contain the point tuples.
      payloadJson: JSON.stringify(parsed.payload),
      expiresAt: Timestamp.fromMillis(receivedAt + data.retentionDays * day)
    })
    return { accepted: true }
  })
}

function retentionCutoff(data: DocumentData | undefined, now: number) {
  return Math.max(data?.retentionCutoff ?? 0, now - (data?.retentionDays ?? 30) * day)
}

function visible(data: DocumentData | undefined, now: number, cutoff: number): data is DocumentData {
  return data?.schemaVersion === 3 && data.receivedAt >= cutoff && data.expiresAt?.toMillis() > now
}

function publicTrip(id: string, data: DocumentData) {
  return { tripId: id, receivedAt: data.receivedAt, payload: JSON.parse(data.payloadJson), shared: data.shared === true }
}

async function readHistory(
  db: Firestore, auth: Auth, tx: Transaction, uid: string, body: Record<string, unknown>, now: number, data: DocumentData | undefined
) {
  if (body.scope === 'partner' && !enabled()) throw unavailable()
  const pair = body.scope === 'partner' ? await livePair(db, tx, uid) : null
  if (body.scope === 'partner' && !pair) throw notShared()
  if (pair && !await activeAccount(auth, pair.partnerUid)) throw notShared()
  const ownerUid = pair?.partnerUid ?? uid
  const owner = pair ? (await tx.get(consentRef(db, ownerUid))).data() : data
  const cutoff = retentionCutoff(owner, now)
  const globalShare = sharesHistory(owner, pair)
  const trips = tripsRef(db, ownerUid)
  if (body.action !== 'list') {
    const id = tripId(body.tripId)
    const data = (await tx.get(trips.doc(id))).data()
    if (!visible(data, now, cutoff) || (pair &&
        (data.partnershipId !== pair.partnershipId || (!globalShare && data.shared !== true)))) throw missingTrip()
    return { trip: publicTrip(id, data) }
  }
  const from = time(body.from)
  const to = time(body.to)
  if (from >= to || to - from > 100 * day || to > now + 8 * day) throw invalidRequest()
  const capture = body.capturedFrom === undefined && body.capturedTo === undefined
    ? null : { from: time(body.capturedFrom), to: time(body.capturedTo) }
  if (capture && capture.from >= capture.to) throw invalidRequest()
  let query = pair ? trips.where('partnershipId', '==', pair.partnershipId) : trips
  if (pair && !globalShare) query = query.where('shared', '==', true)
  query = query.where('receivedAt', '>=', Math.max(cutoff, from)).where('receivedAt', '<', to)
    .orderBy('receivedAt', 'desc').orderBy(FieldPath.documentId(), 'desc')
  if (body.cursor != null) {
    if (typeof body.cursor !== 'string' || body.cursor.length > 54) throw invalidRequest()
    const [receivedAt, id, extra] = body.cursor.split(':')
    if (!/^(0|[1-9]\d*)$/.test(receivedAt) || extra !== undefined) throw invalidRequest()
    const boundary = time(Number(receivedAt))
    if (boundary < from || boundary >= to) throw invalidRequest()
    query = query.startAfter(boundary, tripId(id))
  }
  const snapshots = await tx.get(query.limit(pageSize))
  const last = snapshots.docs.at(-1)
  return {
    trips: snapshots.docs.flatMap(doc => {
      const data = doc.data()
      if (!visible(data, now, cutoff)) return []
      const trip = publicTrip(doc.id, data)
      // Uploads can be delayed by days. Only send tracks overlapping the requested local period.
      // parseLocationTrip enforces increasing capture times. Page cursors still track raw receipts.
      const points = trip.payload.points
      if (capture && (points[0][0] >= capture.to || points.at(-1)[0] < capture.from)) return []
      return [trip]
    }),
    nextCursor: last && snapshots.size === pageSize ? `${last.get('receivedAt')}:${last.id}` : null
  }
}

function validateAction(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object') throw invalidRequest()
  const body = value as Record<string, unknown>
  switch (body.action) {
    case 'status':
    case 'start':
    case 'stop':
    case 'deleteAll':
      if (fields(body, ['action'])) return
      break
    case 'list':
      if (fields(body, ['action', 'from', 'to'], ['scope', 'cursor', 'capturedFrom', 'capturedTo']) &&
          (body.scope === undefined || body.scope === 'self' || body.scope === 'partner')) return
      break
    case 'detail':
    case 'read':
      if (fields(body, ['action', 'tripId'], ['scope']) &&
          (body.scope === undefined || body.scope === 'self' || body.scope === 'partner')) return
      break
    case 'delete':
      if (fields(body, ['action', 'tripId'])) return
      break
    case 'shareTrip':
      if (fields(body, ['action', 'tripId', 'shared']) && typeof body.shared === 'boolean') return
      break
    case 'privacy':
      if (fields(body, ['action'], ['retentionDays', 'shareHistory']) &&
          (body.retentionDays === undefined || [7, 30, 90].some(days => days === body.retentionDays)) &&
          (body.shareHistory === undefined || typeof body.shareHistory === 'boolean')) return
      break
  }
  throw invalidRequest()
}

export async function manageLocationHistory(
  db: Firestore, auth: Auth, uid: string, authenticatedAt: number, body: unknown, client?: NativeClient
) {
  validateAction(body)
  const ref = consentRef(db, uid)
  const legacy = legacyConsentRef(db, uid)
  const trips = tripsRef(db, uid)
  const nativeAllowed = body.action !== 'start' || enabled() && await canStart(client)
  const result = await db.runTransaction(async tx => {
    const now = Date.now()
    const data = (await tx.get(ref)).data()
    const cutoff = retentionCutoff(data, now)
    if (body.action === 'list' || body.action === 'detail' || body.action === 'read') {
      return readHistory(db, auth, tx, uid, body, now, data)
    }
    if (body.action === 'delete' || body.action === 'shareTrip') {
      const doc = await tx.get(trips.doc(tripId(body.tripId)))
      if (body.action === 'delete') {
        if (doc.get('schemaVersion') === 3) {
          // A queued retry must not restore a trip while its device lease is valid.
          tx.set(doc.ref, { expiresAt: Timestamp.fromMillis(now + leaseDuration) })
        }
        return { ok: true }
      }
      const trip = doc.data()
      if (!visible(trip, now, cutoff)) throw missingTrip()
      if (body.shared) {
        const pair = await livePair(db, tx, uid)
        if (!pair || trip.partnershipId !== pair.partnershipId) throw notShared()
      }
      tx.update(doc.ref, { shared: body.shared })
      return { ok: true }
    }
    if (body.action === 'deleteAll') {
      const old = await tx.get(legacy)
      if (old.exists) {
        tx.update(legacy, { ...stopped, ownerKeyId: FieldValue.delete(),
          retentionCutoff: Math.max(old.get('retentionCutoff') ?? 0, now + 1) })
      }
      // Uploads can be stamped at the previous cutoff when the server clock is behind it.
      tx.set(ref, { ...stopped, initialized: false, shareHistory: false, sharingPartnershipId: null,
        retentionCutoff: Math.max(cutoff, now) + 1 }, { merge: true })
      return { ok: true }
    }

    const pair = await livePair(db, tx, uid)
    const [old] = await tx.getAll(legacy, { fieldMask: ['ownerKeyId'] })
    const hasLegacyHistory = typeof old.get('ownerKeyId') === 'string'
    switch (body.action) {
      case 'status':
        return status(data, now, pair, hasLegacyHistory)
      case 'stop':
        tx.set(ref, stopped, { merge: true })
        return status({ ...data, ...stopped }, now, pair, hasLegacyHistory)
      case 'start': {
        if (!nativeAllowed || !pair) throw unavailable()
        const token = randomBytes(32).toString('base64url')
        const next = {
          partnershipId: pair.partnershipId, authenticatedAt, initialized: true,
          expiresAt: now + leaseDuration, tokenHash: digest(token), client: client ?? null,
          retentionDays: data?.retentionDays ?? 30
        }
        tx.set(ref, next, { merge: true })
        return { ...status({ ...data, ...next }, now, pair, hasLegacyHistory), token }
      }
      case 'privacy': {
        if (body.shareHistory === true && !pair) throw notShared()
        const next: DocumentData = {}
        if (typeof body.retentionDays === 'number') {
          next.retentionDays = body.retentionDays
          next.retentionCutoff = Math.max(cutoff, now - next.retentionDays * day)
        }
        if (typeof body.shareHistory === 'boolean') {
          next.shareHistory = body.shareHistory
          next.sharingPartnershipId = body.shareHistory ? pair.partnershipId : null
        }
        if (Object.keys(next).length) tx.set(ref, next, { merge: true })
        return status({ ...data, ...next }, now, pair, hasLegacyHistory)
      }
    }
  })
  if (body.action === 'deleteAll') {
    await Promise.all([shortenStoredRetention(db, ref), shortenStoredRetention(db, legacy)])
  } else if (body.action === 'privacy' && body.retentionDays !== undefined) {
    await shortenStoredRetention(db, ref)
  }
  return result
}

async function shortenStoredRetention(db: Firestore, ref: DocumentReference) {
  const trips = ref.collection('location_history_trips')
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
        if (expiry < (doc.get('expiresAt')?.toMillis?.() ?? Infinity)) {
          tx.update(doc.ref, { expiresAt: Timestamp.fromMillis(expiry) })
        }
      }
      const lastDoc = snapshots.docs.at(-1)
      return lastDoc && snapshots.size === 200 ? { id: lastDoc.id, receivedAt: lastDoc.get('receivedAt') as number } : null
    })
    if (!next) return
    cursor = next
  }
}
