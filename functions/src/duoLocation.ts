import { createHash, randomBytes } from 'node:crypto'
import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import type { Messaging } from 'firebase-admin/messaging'
import { DuoDataError } from './partnershipAccess'
import { isNativeVersionAllowed } from './clientAccess'

const lifetimeMs = 7 * 24 * 60 * 60_000
const onDemandLifetimeMs = 90 * 24 * 60 * 60_000
const maxAgeMs = 24 * 60 * 60_000
const requestCooldownMs = 120_000
const requestLifetimeMs = 45_000
const initialFixLifetimeMs = 5 * 60_000
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const grantRef = (db: Firestore, uid: string) => db.collection('location_grants').doc(uid)
const locationRef = (db: Firestore, pid: string, profileId: string) =>
  db.collection('partnership_locations').doc(pid).collection('location_fixes').doc(profileId)

async function membership(db: Firestore, tx: Transaction, uid: string) {
  const member = (await tx.get(db.collection('members').doc(uid))).data()
  const pid = member?.partnership_id
  const profileId = member?.profile_id
  if (typeof pid !== 'string' || !pid || pid.includes('/') ||
      typeof profileId !== 'string' || !profileId || profileId.includes('/')) return null
  const [profile, pair] = await Promise.all([
    tx.get(db.collection('profiles').doc(profileId)),
    tx.get(db.collection('partnerships').doc(pid))
  ])
  if (profile.get('auth_user_id') !== uid || profile.get('partnership_id') !== pid ||
      ![pair.get('partner1_id'), pair.get('partner2_id')].includes(profileId)) return null
  return { pid, profileId }
}

export async function revokeDuoLocation(db: Firestore, uid: string) {
  await db.runTransaction(async tx => {
    const ref = grantRef(db, uid)
    const grant = (await tx.get(ref)).data()
    if (grant) tx.delete(locationRef(db, grant.pid, grant.profileId))
    tx.delete(ref)
  })
  return { enabled: false }
}

export async function locationSession(db: Firestore, uid: string, authenticatedAt: number, action: unknown, expectedPid: unknown, client?: { platform: 'ios' | 'android'; version: string; build: string }, pushToken?: unknown) {
  if (action === 'stop') return revokeDuoLocation(db, uid)
  if (action !== 'start' && action !== 'resume') throw new DuoDataError(400, 'Nieprawidłowe ustawienie lokalizacji.')
  if (client && (client.version.length > 32 || client.build.length > 32)) {
    throw new DuoDataError(400, 'Nieprawidłowa wersja aplikacji.')
  }
  if (pushToken !== undefined && (!client || typeof pushToken !== 'string' || !/^\S{20,4096}$/.test(pushToken))) {
    throw new DuoDataError(400, 'Nie udało się zarejestrować telefonu do udostępniania lokalizacji.')
  }
  const token = `${encodeURIComponent(uid)}.${randomBytes(32).toString('base64url')}`
  return db.runTransaction(async tx => {
    const member = await membership(db, tx, uid)
    if (!member || member.pid !== expectedPid) throw new DuoDataError(403, 'Brak aktywnej pary.')
    const ref = grantRef(db, uid)
    const previous = (await tx.get(ref)).data()
    const samePair = previous?.pid === member.pid && previous?.profileId === member.profileId
    if (action === 'resume' && (!samePair || (!pushToken && previous.grantId))) return { enabled: false }
    if (previous && !samePair) tx.delete(locationRef(db, previous.pid, previous.profileId))
    const sameDevice = action === 'resume' && samePair && pushToken === previous.pushToken && previous.client?.platform === client?.platform
    const grantId = pushToken ? (sameDevice && previous.grantId || randomBytes(16).toString('hex')) : undefined
    const now = Date.now()
    const initialFixExpiresAt = grantId && action === 'start' ? now + initialFixLifetimeMs : undefined
    const pendingInitialFix = sameDevice && previous.initialFixExpiresAt > now && previous.tokenHash
      ? { tokenHash: previous.tokenHash, initialFixExpiresAt: previous.initialFixExpiresAt } : {}
    tx.set(ref, {
      ...member,
      authenticatedAt,
      ...(client ? { client } : {}),
      ...(grantId ? { grantId, pushToken } : {}),
      ...(sameDevice && previous.request ? { request: previous.request } : {}),
      ...pendingInitialFix,
      ...(!grantId || initialFixExpiresAt ? { tokenHash: hash(token) } : {}),
      ...(initialFixExpiresAt ? { initialFixExpiresAt } : {}),
      expires_at: new Date(now + (grantId ? onDemandLifetimeMs : lifetimeMs))
    })
    return { enabled: true, token, grantId, initialFixExpiresAt }
  })
}

export async function requestDuoLocation(db: Firestore, messaging: Messaging, uid: string, expectedPid: unknown) {
  const secret = randomBytes(32).toString('base64url')
  const delivery = await db.runTransaction(async tx => {
    const member = await membership(db, tx, uid)
    if (!member || member.pid !== expectedPid) throw new DuoDataError(403, 'Brak aktywnej pary.')
    const pair = await tx.get(db.collection('partnerships').doc(member.pid))
    const partnerId = pair.get('partner1_id') === member.profileId ? pair.get('partner2_id') : pair.get('partner1_id')
    if (typeof partnerId !== 'string' || !partnerId || partnerId.includes('/') || partnerId === member.profileId) return null
    const partner = await tx.get(db.collection('profiles').doc(partnerId))
    const partnerUid = partner.get('auth_user_id')
    if (typeof partnerUid !== 'string' || !partnerUid || partnerUid.includes('/') || partnerUid === uid) return null
    const recipient = await membership(db, tx, partnerUid)
    if (recipient?.pid !== member.pid || recipient.profileId !== partnerId) return null
    const ref = grantRef(db, partnerUid)
    const grant = (await tx.get(ref)).data()
    const now = Date.now()
    if (!grant || grant.pid !== member.pid || grant.profileId !== partnerId ||
        grant.expires_at.toMillis() <= now) return null
    const fix = await tx.get(locationRef(db, member.pid, partnerId))
    if (fix.get('captured_at') > now - requestCooldownMs) return 'recent'
    if (!grant.grantId || !grant.pushToken) return null
    if (grant.request?.sentAt > now - requestCooldownMs) return 'cooldown'
    const expiresAt = now + requestLifetimeMs
    const credential = `${encodeURIComponent(partnerUid)}.${secret}`
    tx.update(ref, { request: { tokenHash: hash(credential), sentAt: now, expiresAt } })
    return { token: grant.pushToken as string, grantId: grant.grantId as string,
      platform: grant.client?.platform, credential, expiresAt }
  })
  if (!delivery || typeof delivery === 'string') return { status: delivery || 'unavailable' }
  const data = { action: 'duo_location_request', grantId: delivery.grantId,
    credential: delivery.credential, expiresAt: String(delivery.expiresAt) }
  try {
    await messaging.send(delivery.platform === 'ios' ? {
      token: delivery.token, data,
      apns: { headers: { 'apns-push-type': 'background', 'apns-priority': '5',
        'apns-collapse-id': 'duo-location-request', 'apns-expiration': String(Math.floor(delivery.expiresAt / 1000)) },
        payload: { aps: { contentAvailable: true } } }
    } : {
      token: delivery.token, data, android: { priority: 'high', collapseKey: 'duo-location-request', ttl: requestLifetimeMs }
    })
    return { status: 'requested' }
  } catch (error: any) {
    console.warn('[location] request delivery failed', error?.code || 'unknown')
    return { status: 'unavailable' }
  }
}

function position(body: Record<string, unknown>) {
  const { latitude, longitude, accuracy, captured_at } = body
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 50_000 ||
      typeof captured_at !== 'number' || !Number.isFinite(captured_at) ||
      captured_at < Date.now() - 5 * 60_000 || captured_at > Date.now() + 30_000) {
    throw new DuoDataError(400, 'Nieprawidłowy odczyt lokalizacji.')
  }
  const fields = ['street', 'number', 'city', 'country'] as const
  const source = body.address as Record<string, unknown> | undefined
  const address = Object.fromEntries(fields.map(field => {
    const value = source?.[field]
    return [field, typeof value === 'string' ? value.trim().slice(0, 100) : '']
  }))
  return { latitude, longitude, accuracy, captured_at, address }
}

export async function publishDuoLocation(db: Firestore, auth: Auth, header: string, body: Record<string, unknown>) {
  const token = /^Bearer (\S{1,520})$/i.exec(header)?.[1]
  const fail = () => new DuoDataError(401, 'Sesja udostępniania wygasła.')
  if (!token) throw fail()
  const separator = token.lastIndexOf('.')
  if (separator < 1 || !/^[\w-]{43}$/.test(token.slice(separator + 1))) throw fail()
  let uid: string
  try { uid = decodeURIComponent(token.slice(0, separator)) } catch { throw fail() }
  if (!uid || uid.length > 128 || uid.includes('/')) throw fail()
  const data = position(body)
  const ref = grantRef(db, uid)
  const expectedHash = hash(token)
  const currentGrant = (await ref.get()).data()
  const uploadType = (grant: DocumentData | undefined) => {
    const now = Date.now()
    if (!grant || grant.expires_at.toMillis() <= now) return
    if (grant.tokenHash === expectedHash) {
      if (!grant.grantId) return 'legacy'
      if (grant.initialFixExpiresAt > now) return 'initial'
    }
    if (grant.grantId && grant.request?.tokenHash === expectedHash && grant.request.expiresAt > now) return 'requested'
  }
  if (!currentGrant || !uploadType(currentGrant)) throw fail()
  const client = currentGrant.client
  if (process.env.DUO_APP_CHECK_ENFORCE === 'true' && (
    !['ios', 'android'].includes(client?.platform) ||
    !await isNativeVersionAllowed(client.platform, client.version, client.build)
  )) throw fail()
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  })
  if (!user || user.disabled || Date.parse(user.tokensValidAfterTime ?? '') > currentGrant.authenticatedAt) throw fail()

  return db.runTransaction(async tx => {
    const grant = (await tx.get(ref)).data()
    const type = uploadType(grant)
    if (!grant || !type) throw fail()
    const member = await membership(db, tx, uid)
    if (member?.pid !== grant.pid || member?.profileId !== grant.profileId) throw fail()
    const target = locationRef(db, grant.pid, grant.profileId)
    const previous = (await tx.get(target)).data()
    if (type === 'initial') tx.update(ref, { tokenHash: FieldValue.delete(), initialFixExpiresAt: FieldValue.delete() })
    if (type === 'requested') tx.update(ref, { 'request.tokenHash': FieldValue.delete() })
    if (previous && (previous.captured_at >= data.captured_at || Date.now() - previous.updated_at.toMillis() < 12_000)) {
      return { success: true }
    }
    const now = Date.now()
    tx.set(target, { ...data, updated_at: new Date(now), expires_at: new Date(now + maxAgeMs) })
    if (type === 'initial') {
      tx.set(db.collection('partnership_locations').doc(grant.pid), { initial_fix_revision: FieldValue.increment(1) }, { merge: true })
    }
    if (grant.expires_at.toMillis() - now < maxAgeMs) {
      tx.update(ref, { expires_at: new Date(now + (grant.grantId ? onDemandLifetimeMs : lifetimeMs)) })
    }
    return { success: true }
  })
}

export function removeDuoLocationForPair(db: Firestore, tx: Transaction, uid: string, pid: string, profileId: string) {
  tx.delete(grantRef(db, uid))
  tx.delete(locationRef(db, pid, profileId))
}
