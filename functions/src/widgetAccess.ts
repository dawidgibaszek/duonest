import { createHash } from 'node:crypto'
import type { Auth } from 'firebase-admin/auth'
import { FieldValue, type DocumentData, type DocumentReference, type Firestore } from 'firebase-admin/firestore'
import type { Messaging } from 'firebase-admin/messaging'
import type { RequestHandler } from 'express'
import { isWidgetVersionAllowed } from './clientAccess'
import { locationFixExpiresAt, requestDuoLocation } from './duoLocation'
import { legacyLocationAllowed } from './locationSecurity'
import { DuoDataError, requirePartnership } from './partnershipAccess'
import { readPetWidget } from './petWidget'

const LIFETIME_MS = 14 * 24 * 60 * 60_000
const LOCATION_INTERVAL_MS = 15 * 60_000
const LOCATION_LEASE_MS = 24 * 60 * 60_000
const LOCATION_CACHE_MS = 60 * 60_000
const credentialRef = (db: Firestore, token: string) =>
  db.collection('widget_read_sessions').doc(createHash('sha256').update(token).digest('hex'))

function validCredential(token: unknown): token is string {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
}

// The app proves Firebase Auth and App Check before provisioning a device.
// The extension can only read the widget data for its verified nest.
export function updateWidgetAccess(db: Firestore): RequestHandler {
  return async (req, res) => {
    const user = (req as typeof req & { user: { uid: string; auth_time: number } }).user
    const token = req.body?.token
    if (!validCredential(token)) return res.status(400).json({ error: 'invalid_widget_credential' })
    const ref = credentialRef(db, token)
    try {
      const accepted = await db.runTransaction(async tx => {
        const existing = (await tx.get(ref)).data()
        if (existing && existing.uid !== user.uid) return false
        if (req.body?.revoke === true) {
          if (existing) tx.delete(ref)
          return true
        }
        if (process.env.DUO_APP_CHECK_ENFORCE === 'true' && !res.locals.duoPlatform) return false
        let access
        try {
          access = await requirePartnership(tx, db, user.uid)
        } catch (error) {
          if (error instanceof DuoDataError && error.status === 403) return false
          throw error
        }
        const keepLocationSubscription = existing?.partnershipId === access.partnershipId &&
          existing.profileId === access.profileId && typeof existing.widgetLocationDueAt === 'number' &&
          typeof existing.widgetLocationActiveUntil === 'number' && await legacyLocationAllowed(db, tx)
        tx.set(ref, {
          uid: user.uid,
          profileId: access.profileId,
          partnershipId: access.partnershipId,
          authenticatedAt: user.auth_time * 1000,
          platform: res.locals.duoPlatform === 'android' ? 'android' : 'ios',
          version: req.get('X-DuoNest-Version') ?? '',
          build: req.get('X-DuoNest-Build') ?? '',
          expires_at: new Date(Date.now() + LIFETIME_MS),
          ...(keepLocationSubscription ? {
                widgetLocationDueAt: existing.widgetLocationDueAt,
                widgetLocationActiveUntil: existing.widgetLocationActiveUntil
              } : {})
        })
        return true
      })
      return accepted ? res.json({ success: true }) : res.status(403).json({ error: 'widget_access_denied' })
    } catch {
      return res.status(503).json({ error: 'widget_unavailable' })
    }
  }
}

export function readWidgetDoodle(db: Firestore, auth: Auth): RequestHandler {
  return readWidgetData(db, auth, 'doodle')
}

export function readWidgetLocation(db: Firestore, auth: Auth, messaging?: Messaging): RequestHandler {
  return readWidgetData(db, auth, 'location', messaging)
}

export function readWidgetPet(db: Firestore, auth: Auth): RequestHandler {
  return readWidgetData(db, auth, 'pet')
}

function widgetToken(req: Parameters<RequestHandler>[0]) {
  return req.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
}

async function widgetAccountIsValid(auth: Auth, session: DocumentData) {
  if (widgetExpired(session)) return false
  const user = await auth.getUser(session.uid).catch(error => {
    if (error.code === 'auth/user-not-found') return null
    throw error
  })
  return user && !user.disabled &&
    !(Date.parse(user.tokensValidAfterTime ?? '') > session.authenticatedAt)
}

function distanceMeters(first: DocumentData, second: DocumentData) {
  const radians = Math.PI / 180
  const lat = (second.latitude - first.latitude) * radians / 2
  const lng = (second.longitude - first.longitude) * radians / 2
  const chord = Math.sin(lat) ** 2 + Math.sin(lng) ** 2 *
    Math.cos(first.latitude * radians) * Math.cos(second.latitude * radians)
  return Math.round(12_742_017.6 * Math.asin(Math.sqrt(Math.min(1, chord))))
}

export function removeWidgetAccess(db: Firestore, scope: 'location' | 'session'): RequestHandler {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const token = widgetToken(req)
    if (!token) return res.sendStatus(401)
    try {
      const ref = credentialRef(db, token)
      await db.runTransaction(async tx => {
        const session = (await tx.get(ref)).data()
        if (!session || widgetExpired(session)) return
        if (scope === 'session') {
          tx.set(ref, { revoked: true, expires_at: session.expires_at ?? new Date(Date.now() + LIFETIME_MS) })
        } else if (typeof session.widgetLocationDueAt === 'number') tx.update(ref, {
          widgetLocationActiveUntil: FieldValue.delete(),
          widgetLocationDueAt: FieldValue.delete()
        })
      })
      return res.sendStatus(204)
    } catch {
      return res.sendStatus(503)
    }
  }
}

async function reserveWidgetLocation(
  db: Firestore, ref: DocumentReference, session: DocumentData, heartbeat: boolean
) {
  return db.runTransaction(async tx => {
    if (!await legacyLocationAllowed(db, tx)) return false
    const current = (await tx.get(ref)).data()
    const now = Date.now()
    if (!current || widgetExpired(current) || session.uid !== current.uid ||
        session.partnershipId !== current.partnershipId || session.profileId !== current.profileId ||
        session.authenticatedAt !== current.authenticatedAt) return false
    if (!heartbeat && !(current.widgetLocationDueAt <= now)) return false
    if (!heartbeat && !(current.widgetLocationActiveUntil > now)) {
      tx.update(ref, {
        widgetLocationActiveUntil: FieldValue.delete(),
        widgetLocationDueAt: FieldValue.delete()
      })
      return false
    }
    const due = !(current.widgetLocationDueAt > now)
    const next = due ? now + LOCATION_INTERVAL_MS : current.widgetLocationDueAt
    if (due || (heartbeat && !(current.widgetLocationActiveUntil > now + LOCATION_LEASE_MS / 2))) {
      tx.update(ref, {
        widgetLocationDueAt: next,
        ...(heartbeat ? { widgetLocationActiveUntil: now + LOCATION_LEASE_MS } : {})
      })
    }
    return due
  })
}

export async function scheduleWidgetLocationRequests(db: Firestore, auth: Auth, messaging: Messaging) {
  if (!await legacyLocationAllowed(db)) return
  const due = await db.collection('widget_read_sessions')
    .where('widgetLocationDueAt', '<=', Date.now()).orderBy('widgetLocationDueAt').limit(200).get()
  for (let index = 0; index < due.docs.length; index += 12) {
    const batch = due.docs.slice(index, index + 12)
    const results = await Promise.allSettled(batch.map(async doc => {
      const session = doc.data()
      if (!await reserveWidgetLocation(db, doc.ref, session, false)) return
      if (!await widgetAccountIsValid(auth, session) ||
          !await isWidgetVersionAllowed(session.platform === 'android' ? 'android' : 'ios', session.version, session.build)) return
      await requestDuoLocation(db, messaging, session.uid, session.partnershipId, 'widget', doc.ref)
    }))
    if (results.some(result => result.status === 'rejected')) {
      console.warn('[location] some scheduled widget requests could not be processed')
    }
  }
}

function readWidgetData(db: Firestore, auth: Auth, kind: 'doodle' | 'location' | 'pet', messaging?: Messaging): RequestHandler {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const token = widgetToken(req)
    if (!token) return res.status(401).json({ error: 'widget_credential_required' })

    try {
      const ref = credentialRef(db, token)
      const session = (await ref.get()).data()
      if (!session || !await widgetAccountIsValid(auth, session)) {
        return res.status(401).json({ error: 'widget_session_expired' })
      }
      if (!await isWidgetVersionAllowed(session.platform === 'android' ? 'android' : 'ios', session.version, session.build)) {
        return res.status(426).json({ error: 'update_required' })
      }

      const result = await db.runTransaction(async tx => {
        const [access, member, profile, nest] = await tx.getAll(
          ref,
          db.collection('members').doc(session.uid),
          db.collection('profiles').doc(session.profileId),
          db.collection('partnerships').doc(session.partnershipId)
        )
        if (!access || !member || !profile || !nest) return null
        const current = access.data()
        if (!current || widgetExpired(current) || current.uid !== session.uid ||
            current.profileId !== session.profileId || current.partnershipId !== session.partnershipId ||
            member.get('profile_id') !== session.profileId || member.get('partnership_id') !== session.partnershipId ||
            profile.get('auth_user_id') !== session.uid || profile.get('partnership_id') !== session.partnershipId ||
            ![nest.get('partner1_id'), nest.get('partner2_id')].includes(session.profileId)) return null

        const readAt = kind === 'location' ? access.readTime.seconds * 1_000_000 + Math.floor(access.readTime.nanoseconds / 1000) : undefined
        if (kind === 'pet') return readPetWidget(tx, nest, profile)
        if (kind === 'location' && !await legacyLocationAllowed(db, tx)) return { readAt, location: null, sharing: false }
        const partnerId = nest.get('partner1_id') === session.profileId ? nest.get('partner2_id') : nest.get('partner1_id')
        if (typeof partnerId !== 'string' || !partnerId || partnerId.includes('/') || partnerId === session.profileId) {
          return kind === 'location' ? { readAt, location: null } : { doodle: null }
        }

        if (kind === 'location') {
          const partner = await tx.get(db.collection('profiles').doc(partnerId))
          const partnerUid = partner.get('auth_user_id')
          if (partner.get('partnership_id') !== session.partnershipId || typeof partnerUid !== 'string' || !partnerUid || partnerUid.includes('/')) return { readAt, location: null }
          const pairLocation = db.collection('partnership_locations').doc(session.partnershipId)
          const [partnerMember, grant, fix, request] = await tx.getAll(
            db.collection('members').doc(partnerUid),
            db.collection('location_grants').doc(partnerUid),
            pairLocation.collection('location_fixes').doc(partnerId),
            pairLocation.collection('location_requests').doc(partnerId)
          )
          const data = fix.data()
          const expiresAt = locationFixExpiresAt(grant.data(), data)
          const now = Date.now()
          const sharing = partnerMember.get('profile_id') === partnerId && partnerMember.get('partnership_id') === session.partnershipId &&
            grant.get('pid') === session.partnershipId && grant.get('profileId') === partnerId &&
            grant.get('sessionExpiresAt') > now && grant.get('expires_at')?.toMillis?.() > now
          const status = sharing ? request?.data() : undefined
          const locationRequest = status?.sessionVersion === grant.get('sessionVersion') &&
            typeof status?.requestId === 'string' && typeof status.expiresAt === 'number' && status.expiresAt > now - LOCATION_INTERVAL_MS
            ? { requestId: status.requestId, expiresAt: status.expiresAt,
                status: status.status === 'pending' && status.expiresAt <= now ? 'timeout' : status.status }
            : undefined
          const location = sharing && expiresAt > now && data ? {
            latitude: data.latitude, longitude: data.longitude, accuracy: data.accuracy,
            captured_at: data.captured_at, expires_at: Math.min(expiresAt, now + LOCATION_CACHE_MS), address: data.address
          } : null
          let distance: number | undefined
          let distanceExpiresAt: number | undefined
          if (location && location.captured_at > now - LOCATION_INTERVAL_MS) {
            const [ownGrant, ownFix] = await tx.getAll(
              db.collection('location_grants').doc(session.uid), pairLocation.collection('location_fixes').doc(session.profileId)
            )
            const own = ownFix.data()
            const ownExpires = locationFixExpiresAt(ownGrant.data(), own)
            if (own && own.captured_at > now - LOCATION_INTERVAL_MS && ownExpires > now &&
                ownGrant.get('pid') === session.partnershipId && ownGrant.get('profileId') === session.profileId) {
              distance = distanceMeters(location, own)
              distanceExpiresAt = Math.min(ownExpires, location.expires_at,
                own.captured_at + LOCATION_INTERVAL_MS, location.captured_at + LOCATION_INTERVAL_MS)
            }
          }
          return { readAt, partnerName: partner.get('name') || '', sharing, request: locationRequest,
            location, distanceMeters: distance, distanceExpiresAt }
        }

        const snapshot = await tx.get(db.collection('daily_doodles')
          .where('partnership_id', '==', session.partnershipId)
          .where('author_id', '==', partnerId)
          .orderBy('day_key', 'desc').limit(1))
        const doc = snapshot.docs[0]
        const doodle = doc?.data()
        return { doodle: Array.isArray(doodle?.strokes) && doodle.strokes.length ? {
          id: doc.id,
          updated_at: doodle.updated_at,
          author_name: doodle.author_name,
          strokes: doodle.strokes
        } : null }
      }, { readOnly: true })
      if (!result) return res.status(403).json({ error: 'widget_access_denied' })
      let requested: { status: 'pending'; requestId: string; expiresAt: number } | undefined
      if (kind === 'location' && messaging && req.query?.refresh === '1') {
        try {
          if (await reserveWidgetLocation(db, ref, session, true)) {
            const attempt = await requestDuoLocation(db, messaging, session.uid, session.partnershipId, 'widget', ref)
            if ((attempt.status === 'requested' || attempt.status === 'pending') && 'requestId' in attempt && attempt.requestId) {
              requested = { status: 'pending', requestId: attempt.requestId, expiresAt: attempt.expiresAt }
            }
          }
        } catch {
          console.warn('[location] widget refresh request could not be processed')
        }
      }
      if (kind === 'location' && !await legacyLocationAllowed(db)) {
        return res.json({ readAt: 'readAt' in result ? result.readAt : undefined, location: null, sharing: false })
      }
      return res.json(requested ? { ...result, request: requested } : result)
    } catch {
      return res.status(503).json({ error: 'widget_unavailable' })
    }
  }
}

function widgetExpired(session: FirebaseFirestore.DocumentData) {
  const expiry = session.expires_at?.toMillis() ?? session.expiresAt
  return session.revoked === true || typeof expiry !== 'number' || expiry <= Date.now()
}
