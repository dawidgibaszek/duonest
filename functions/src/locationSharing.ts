import type { Auth } from 'firebase-admin/auth'
import { createHash } from 'node:crypto'
import { FieldPath, FieldValue, Timestamp, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore'
import { legacyLocationAllowed, locationE2eeOnly, locationHistoryFeatureEnabled } from './locationSecurity'
import { documentId, DuoDataError, requirePartnership } from './partnershipAccess'

const day = 86_400_000
const fixLifetime = 15 * 60_000
const requestLifetime = 2 * 60_000
const tripLifetime = 30 * day
const grantLifetime = 90 * day
const pageSize = 25
const itemIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const invalid = () => new DuoDataError(400, 'location_sharing_invalid')
const unavailable = () => new DuoDataError(403, 'location_sharing_unavailable')
const grantRef = (db: Firestore, ownerUid: string) => db.collection('location_sharing_grants').doc(ownerUid)
const epochRef = (db: Firestore, ownerUid: string, keyId: string) =>
  grantRef(db, ownerUid).collection('location_sharing_epochs').doc(keyId)
const historyRef = (db: Firestore, ownerUid: string) => db.collection('location_history_consents').doc(ownerUid)

type Kind = 'fix' | 'trip'

interface Pair {
  partnershipId: string
  peerUid: string
}

interface Grant {
  keyId: string
  partnershipId: string
  recipientUid: string
  accepted: boolean
  shareFix: boolean
  shareHistory: boolean
  autoHistory?: boolean
  offeredAt: number
  expiresAt: number
  lastFixAt?: number
  lastFixId?: string
  fixRequestedAt?: number
  lastFixRequestAt?: number
}

const packets = (db: Firestore, ownerUid: string, keyId: string, kind: Kind) =>
  epochRef(db, ownerUid, keyId).collection(kind === 'fix' ? 'location_shared_fixes' : 'location_shared_trips')

function isBase64Url(value: unknown, minBytes: number, maxBytes = minBytes): value is string {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes * 4 / 3) || !/^[\w-]+$/.test(value)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length >= minBytes && bytes.length <= maxBytes && bytes.toString('base64url') === value
}

function fields(value: unknown, allowed: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key))
}

function itemId(value: unknown): string {
  if (typeof value !== 'string' || !itemIdPattern.test(value)) throw invalid()
  return value
}

function packetKind(value: unknown): Kind {
  if (value !== 'fix' && value !== 'trip') throw invalid()
  return value
}

export function parseSharedEnvelope(value: unknown, kind: Kind) {
  if (!fields(value, ['keyId', 'nonce', 'ciphertext'])) throw invalid()
  const { keyId, nonce, ciphertext } = value
  if (!isBase64Url(keyId, 16) || !isBase64Url(nonce, 12) ||
      !isBase64Url(ciphertext, 32, kind === 'fix' ? 2048 : 120 * 1024)) throw invalid()
  return { keyId, nonce, ciphertext }
}

async function paired(tx: Transaction, db: Firestore, uid: string): Promise<Pair | null> {
  try {
    const own = await requirePartnership(tx, db, uid)
    const peerProfileId = own.partnership.partner1_id === own.profileId
      ? own.partnership.partner2_id : own.partnership.partner1_id
    if (!peerProfileId || peerProfileId === own.profileId) return null
    const peerProfile = await tx.get(db.collection('profiles').doc(documentId(peerProfileId)))
    const peerUid = peerProfile.get('auth_user_id')
    if (typeof peerUid !== 'string' || !peerUid || peerUid === uid) return null
    documentId(peerUid)
    const peer = await requirePartnership(tx, db, peerUid)
    return peer.partnershipId === own.partnershipId && peer.profileId === peerProfileId
      ? { partnershipId: own.partnershipId, peerUid } : null
  } catch (error) {
    if (error instanceof DuoDataError && (error.status === 403 || error.status === 400)) return null
    throw error
  }
}

async function activeAccount(auth: Auth, uid: string) {
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  })
  return user && !user.disabled ? user : null
}

function currentGrant(data: DocumentData | undefined, pair: Pair, recipientUid: string, now: number): Grant | null {
  if (!data || data.partnershipId !== pair.partnershipId || data.recipientUid !== recipientUid ||
    !isBase64Url(data.keyId, 16) || !Number.isSafeInteger(data.expiresAt) || data.expiresAt <= now) return null
  return data as Grant
}

function publicGrant(grant: Grant | null) {
  return grant ? { keyId: grant.keyId, shareFix: grant.shareFix, shareHistory: grant.shareHistory,
    autoHistory: grant.autoHistory === true, accepted: grant.accepted, expiresAt: grant.expiresAt } : null
}

function pendingRequest(grant: Grant | null, now: number) {
  const at = grant?.fixRequestedAt
  return at && now - at < requestLifetime ? at : undefined
}

function allowedScope(grant: Grant | null, kind: Kind): grant is Grant {
  return !!grant && grant.accepted === true && (kind === 'fix' ? grant.shareFix : grant.shareHistory) === true
}

function shareItem(id: string, kind: Kind, data: DocumentData | undefined, now: number) {
  const expiresAt = data?.visibleUntil
  if (typeof expiresAt !== 'number' || expiresAt <= now || !data?.envelope) return null
  return { id, kind, receivedAt: data.receivedAt as number, expiresAt, envelope: data.envelope }
}

function validSource(data: DocumentData | undefined, cutoff: number, now: number) {
  return data?.schemaVersion === 2 && data.receivedAt >= cutoff && data.expiresAt?.toMillis() > now
}

async function sourceCutoff(db: Firestore, tx: Transaction, ownerUid: string, now: number) {
  const consent = (await tx.get(historyRef(db, ownerUid))).data()
  return Math.max(consent?.retentionCutoff ?? 0, now - (consent?.retentionDays ?? 30) * day)
}

async function ownerTripSource(db: Firestore, tx: Transaction, ownerUid: string, id: string, now: number) {
  const cutoff = await sourceCutoff(db, tx, ownerUid, now)
  const [doc] = await tx.getAll(historyRef(db, ownerUid).collection('location_history_trips').doc(id),
    { fieldMask: ['schemaVersion', 'expiresAt', 'receivedAt'] })
  const data = doc.data()
  return validSource(data, cutoff, Date.now()) ? data : null
}

export function stopLocationSharingForPair(db: Firestore, tx: Transaction, uid: string) {
  tx.delete(grantRef(db, uid))
  tx.delete(recoveryRef(db, uid))
}

const recoveryRef = (db: Firestore, uid: string) => grantRef(db, uid).collection('recovery').doc('backup')
const recoveryLifetime = 15 * 60_000

async function recoverHistory(
  db: Firestore, tx: Transaction, uid: string, pair: Pair,
  outgoing: Grant | null, body: Record<string, unknown>, now: number
) {
  const ownRef = recoveryRef(db, uid)
  const peerRef = recoveryRef(db, pair.peerUid)
  const [ownDoc, peerDoc] = await tx.getAll(ownRef, peerRef)
  const own = ownDoc.data()
  const peer = peerDoc.data()
  const ownValid = own?.partnershipId === pair.partnershipId
  const peerValid = peer?.partnershipId === pair.partnershipId
  const pending = peerValid && peer?.request?.expiresAt > now && !peer.request.release
  switch (body.action) {
    case 'recoveryStatus':
      if (ownValid && own?.request?.expiresAt <= now) tx.update(ownRef, { request: FieldValue.delete() })
      return {
        configured: ownValid, canConfigure: outgoing?.accepted === true,
        incoming: pending ? { id: peer!.request.id, backupId: peer!.id, envelope: peer!.envelope } : null
      }
    case 'recoverySetup': {
      if (!outgoing?.accepted) throw unavailable()
      const id = itemId(body.id)
      const envelope = parseSharedEnvelope(body.envelope, 'fix')
      if (envelope.keyId !== outgoing.keyId) throw invalid()
      if (ownValid) {
        if (own?.id === id && own.envelope.nonce === envelope.nonce && own.envelope.ciphertext === envelope.ciphertext) return {}
        throw new DuoDataError(409, 'location_recovery_already_configured')
      }
      tx.set(ownRef, { id, partnershipId: pair.partnershipId, keyId: envelope.keyId, envelope })
      return {}
    }
    case 'recoveryRequest': {
      if (!ownValid) throw unavailable()
      const id = itemId(body.id)
      if (!isBase64Url(body.proof, 32)) throw invalid()
      if (own?.request?.id === id && own.request.proof === body.proof && own.request.expiresAt > now) return {}
      tx.update(ownRef, { request: { id, proof: body.proof, expiresAt: now + recoveryLifetime } })
      return {}
    }
    case 'recoveryApprove': {
      if (!pending || peer!.request.id !== itemId(body.id) || peer!.id !== itemId(body.backupId)) throw unavailable()
      const release = parseSharedEnvelope(body.envelope, 'fix')
      tx.update(peerRef, { 'request.release': release })
      return {}
    }
    case 'recoveryCollect':
    case 'recoveryFinish': {
      if (!ownValid || own?.request?.expiresAt <= now || own?.request?.id !== itemId(body.id) ||
        !isBase64Url(body.secret, 32) || createHash('sha256').update(body.secret).digest('base64url') !== own.request.proof) {
        throw unavailable()
      }
      if (body.action === 'recoveryFinish') {
        tx.update(ownRef, { request: FieldValue.delete() })
        return {}
      }
      return { backupId: own.id, envelope: own.request.release ?? null }
    }
    default:
      throw invalid()
  }
}

export async function removeCurrentSharedTrip(db: Firestore, tx: Transaction, uid: string, id: string) {
  const keyId = (await tx.get(grantRef(db, uid))).get('keyId')
  if (isBase64Url(keyId, 16)) tx.delete(packets(db, uid, keyId, 'trip').doc(itemId(id)))
}

export async function stopLocationTripSharing(db: Firestore, tx: Transaction, uid: string) {
  const ref = grantRef(db, uid)
  if ((await tx.get(ref)).get('shareHistory') === true) tx.update(ref, { shareHistory: false, autoHistory: false })
}

async function preparePacket(
  db: Firestore, tx: Transaction, ownerUid: string, grant: Grant, kind: Kind, id: string,
  envelope: ReturnType<typeof parseSharedEnvelope>, now: number
) {
  const packet = packets(db, ownerUid, grant.keyId, kind).doc(id)
  // The receipt survives physical TTL of the payload so retries cannot revive stale data.
  const receipt = epochRef(db, ownerUid, grant.keyId).collection('location_sharing_receipts').doc(`${kind}-${id}`)
  const snapshots = await tx.getAll(packet, receipt)
  if (snapshots.some(doc => doc.exists)) return null
  return (visibleUntil: number) => {
    tx.create(receipt, { expiresAt: Timestamp.fromMillis(grant.expiresAt) })
    tx.create(packet, { receivedAt: now, visibleUntil, expiresAt: Timestamp.fromMillis(visibleUntil), envelope })
  }
}

export async function prepareAutomaticTripShare(
  db: Firestore, tx: Transaction, ownerUid: string, pid: string, id: string,
  envelope: ReturnType<typeof parseSharedEnvelope>, sourceExpiresAt: number, now: number
): Promise<(() => void) | null> {
  const data = (await tx.get(grantRef(db, ownerUid))).data()
  if (data?.partnershipId !== pid || data?.keyId !== envelope.keyId ||
    data?.accepted !== true || data?.shareHistory !== true || data?.autoHistory !== true) return null
  const pair = await paired(tx, db, ownerUid)
  if (!pair || pair.partnershipId !== pid) return null
  const grant = currentGrant(data, pair, pair.peerUid, Date.now())
  if (!grant || !Number.isSafeInteger(sourceExpiresAt) || sourceExpiresAt <= Date.now()) return null
  const visibleUntil = Math.min(grant.expiresAt, sourceExpiresAt, now + tripLifetime)
  const stage = await preparePacket(db, tx, ownerUid, grant, 'trip', itemId(id), envelope, now)
  return stage ? () => stage(visibleUntil) : null
}

export async function manageLocationSharing(db: Firestore, auth: Auth, uid: string, body: Record<string, unknown>) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid()
  const ownRef = grantRef(db, uid)
  return db.runTransaction(async tx => {
    const e2eeOnly = !await legacyLocationAllowed(db, tx)
    const enabled = e2eeOnly && locationHistoryFeatureEnabled() && await locationE2eeOnly(db, tx)
    const status = (pair: Pair | null, outgoing: Grant | null, incoming: Grant | null) => {
      const now = Date.now()
      return {
        available: !!pair, e2eeOnly, ...pair, outgoing: publicGrant(outgoing), incoming: publicGrant(incoming),
        fixRequestedAt: pendingRequest(outgoing, now), requestedFixAt: pendingRequest(incoming, now)
      }
    }
    const pair = enabled ? await paired(tx, db, uid) : null
    if (!pair) {
      if (body.action === 'revoke' && (body.direction == null || body.direction === 'outgoing')) {
        if (!fields(body, ['action', 'direction', 'keyId']) ||
          (body.keyId != null && !isBase64Url(body.keyId, 16))) throw invalid()
        const current = (await tx.get(ownRef)).data()
        if (body.keyId == null || body.keyId === current?.keyId) stopLocationSharingForPair(db, tx, uid)
      } else if (body.action !== 'status') throw unavailable()
      return status(null, null, null)
    }

    const otherRef = grantRef(db, pair.peerUid)
    const [own, other] = await tx.getAll(ownRef, otherRef)
    const peer = await activeAccount(auth, pair.peerUid)
    const now = Date.now()
    const outgoing = currentGrant(own.data(), pair, pair.peerUid, now)
    let incoming = currentGrant(other.data(), pair, uid, now)
    if (incoming && (!peer || (Date.parse(peer.tokensValidAfterTime ?? '') || 0) > incoming.offeredAt)) incoming = null
    if (!peer && body.action !== 'status' && body.action !== 'revoke' && body.action !== 'unpublish') throw unavailable()
    if (typeof body.action === 'string' && body.action.startsWith('recovery')) {
      return recoverHistory(db, tx, uid, pair, outgoing, body, now)
    }

    switch (body.action) {
      case 'status': {
        const request = peer ? (await tx.get(recoveryRef(db, pair.peerUid))).data() : undefined
        return { ...status(peer ? pair : null, peer ? outgoing : null, incoming),
          recoveryPending: request?.partnershipId === pair.partnershipId &&
            request.request?.expiresAt > now && !request.request.release }
      }
      case 'offer': {
        if (!fields(body, ['action', 'keyId', 'shareFix', 'shareHistory', 'autoHistory', 'recoveryOnly']) ||
          !isBase64Url(body.keyId, 16) || typeof body.shareFix !== 'boolean' || typeof body.shareHistory !== 'boolean' ||
          (body.autoHistory !== undefined && typeof body.autoHistory !== 'boolean') ||
          (body.autoHistory === true && !body.shareHistory) ||
          (body.recoveryOnly !== undefined && typeof body.recoveryOnly !== 'boolean') ||
          (body.recoveryOnly === true ? body.shareFix || body.shareHistory : !body.shareFix && !body.shareHistory)) throw invalid()
        const autoHistory = body.autoHistory === true
        if (outgoing?.keyId === body.keyId && outgoing.shareFix === body.shareFix && outgoing.shareHistory === body.shareHistory &&
          (outgoing.autoHistory === true) === autoHistory) {
          return status(pair, outgoing, incoming)
        }
        const epoch = epochRef(db, uid, body.keyId)
        if ((await tx.get(epoch)).exists) throw new DuoDataError(409, 'location_sharing_key_used')
        const expiresAt = now + grantLifetime
        const grant: Grant = { keyId: body.keyId, partnershipId: pair.partnershipId, recipientUid: pair.peerUid,
          shareFix: body.shareFix, shareHistory: body.shareHistory, autoHistory, accepted: false, offeredAt: now, expiresAt }
        tx.create(epoch, { expiresAt: Timestamp.fromMillis(expiresAt + grantLifetime) })
        tx.set(ownRef, { ...grant, deleteAfter: Timestamp.fromMillis(expiresAt) })
        return status(pair, grant, incoming)
      }
      case 'accept': {
        if (!fields(body, ['action', 'keyId']) || !isBase64Url(body.keyId, 16)) throw invalid()
        if (!incoming || incoming.keyId !== body.keyId) throw unavailable()
        if (!incoming.accepted) tx.update(otherRef, { accepted: true })
        return status(pair, outgoing, { ...incoming, accepted: true })
      }
      case 'revoke': {
        if (!fields(body, ['action', 'direction', 'keyId']) ||
          (body.direction != null && body.direction !== 'incoming' && body.direction !== 'outgoing') ||
          (body.keyId != null && !isBase64Url(body.keyId, 16))) throw invalid()
        if (body.direction === 'incoming') {
          if (!incoming || (body.keyId != null && body.keyId !== incoming.keyId)) return status(pair, outgoing, incoming)
          tx.delete(otherRef)
          return status(pair, outgoing, null)
        }
        if (body.keyId != null && body.keyId !== own.get('keyId')) return status(pair, outgoing, incoming)
        tx.delete(ownRef)
        return status(pair, null, incoming)
      }
      case 'requestFix': {
        if (!fields(body, ['action'])) throw invalid()
        if (!allowedScope(incoming, 'fix')) throw unavailable()
        if (now - (incoming.lastFixRequestAt ?? 0) < requestLifetime) return status(pair, outgoing, incoming)
        const request = { fixRequestedAt: now, lastFixRequestAt: now }
        tx.update(otherRef, request)
        return status(pair, outgoing, { ...incoming, ...request })
      }
      case 'unpublish': {
        if (!fields(body, ['action', 'kind', 'id']) || body.kind !== 'trip') throw invalid()
        const id = itemId(body.id)
        if (outgoing) tx.delete(packets(db, uid, outgoing.keyId, 'trip').doc(id))
        return { accepted: true }
      }
      case 'publish': {
        if (!fields(body, ['action', 'kind', 'id', 'envelope'])) throw invalid()
        const kind = packetKind(body.kind)
        const id = itemId(body.id)
        const envelope = parseSharedEnvelope(body.envelope, kind)
        if (!allowedScope(outgoing, kind) || outgoing.keyId !== envelope.keyId) throw unavailable()
        const stage = await preparePacket(db, tx, uid, outgoing, kind, id, envelope, now)
        if (!stage) return { accepted: true }
        if (kind === 'fix' && now - (outgoing.lastFixAt ?? 0) < 2000) throw new DuoDataError(429, 'location_sharing_rate')
        let visibleUntil = Math.min(outgoing.expiresAt, now + fixLifetime)
        if (kind === 'trip') {
          const source = await ownerTripSource(db, tx, uid, id, now)
          if (!source) throw new DuoDataError(404, 'location_sharing_trip_missing')
          visibleUntil = Math.min(outgoing.expiresAt, source.expiresAt.toMillis(), now + tripLifetime)
        }
        stage(visibleUntil)
        if (kind === 'fix') tx.update(ownRef, { lastFixId: id, lastFixAt: now, fixRequestedAt: null })
        return { accepted: true }
      }
      case 'read': {
        if (!fields(body, ['action', 'kind', 'id'])) throw invalid()
        const kind = packetKind(body.kind)
        if (!allowedScope(incoming, kind)) return { item: null }
        const id = kind === 'fix' && body.id == null ? incoming.lastFixId : itemId(body.id)
        if (kind === 'trip' && id && !await ownerTripSource(db, tx, pair.peerUid, id, now)) return { item: null }
        const packet = id && (await tx.get(packets(db, pair.peerUid, incoming.keyId, kind).doc(id))).data()
        return { item: packet ? shareItem(id!, kind, packet, Date.now()) : null }
      }
      case 'list': {
        if (!fields(body, ['action', 'kind', 'cursor'])) throw invalid()
        const kind = packetKind(body.kind)
        if (!allowedScope(incoming, kind)) return { items: [], nextCursor: null }
        const collection = packets(db, pair.peerUid, incoming.keyId, kind)
        if (kind === 'fix') {
          const id = incoming.lastFixId
          const fix = id ? shareItem(id, kind, (await tx.get(collection.doc(id))).data(), Date.now()) : null
          return { items: fix ? [fix] : [], nextCursor: null }
        }
        let query = collection.where('receivedAt', '>=', now - tripLifetime)
          .orderBy('receivedAt', 'desc').orderBy(FieldPath.documentId(), 'desc').limit(pageSize)
        if (body.cursor != null) {
          if (typeof body.cursor !== 'string' || body.cursor.length > 54) throw invalid()
          const [timestamp, id, extra] = body.cursor.split(':')
          if (!/^\d{1,15}$/.test(timestamp) || extra != null) throw invalid()
          query = query.startAfter(Number(timestamp), itemId(id))
        }
        const page = await tx.get(query)
        const last = page.docs.at(-1)
        if (!last) return { items: [], nextCursor: null }
        const cutoff = await sourceCutoff(db, tx, pair.peerUid, now)
        const ownerTrips = historyRef(db, pair.peerUid).collection('location_history_trips')
        const sources = await tx.getAll(...page.docs.map(doc => ownerTrips.doc(doc.id)),
          { fieldMask: ['schemaVersion', 'expiresAt', 'receivedAt'] })
        const checkedAt = Date.now()
        const visibleIds = new Set(sources.filter(doc => validSource(doc.data(), cutoff, checkedAt)).map(doc => doc.id))
        return {
          items: page.docs.flatMap(doc => {
            if (!visibleIds.has(doc.id)) return []
            const item = shareItem(doc.id, kind, doc.data(), checkedAt)
            return item ? [item] : []
          }),
          nextCursor: last && page.size === pageSize ? `${last.get('receivedAt')}:${last.id}` : null
        }
      }
      default:
        throw invalid()
    }
  })
}
