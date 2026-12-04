import { createHash, randomBytes } from 'node:crypto'
import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import type { Messaging } from 'firebase-admin/messaging'
import { DuoDataError } from './partnershipAccess'
import { sendLocationPush } from './pushCore'
import { isNativeVersionAllowed } from './clientAccess'

const lifetimeMs = 7 * 24 * 60 * 60_000
const onDemandLifetimeMs = 90 * 24 * 60 * 60_000
const maxAgeMs = 24 * 60 * 60_000
const requestCooldownMs = 120_000
const requestLifetimeMs = 90_000
const initialFixLifetimeMs = 5 * 60_000
const initialFixRetryDelayMs = 40_000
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

export async function revokeDuoLocation(db: Firestore, uid: string, expectedGrant?: unknown, expectedPid?: unknown, expectedVersion?: unknown) {
  await db.runTransaction(async tx => {
    const ref = grantRef(db, uid)
    const grant = (await tx.get(ref)).data()
    if (expectedVersion !== undefined && expectedVersion !== grant?.sessionVersion) return
    if (expectedGrant !== undefined && grant?.grantId !== expectedGrant) return
    if (expectedPid !== undefined && grant?.pid !== expectedPid) return
    if (grant) tx.delete(locationRef(db, grant.pid, grant.profileId))
    tx.delete(ref)
  })
  return { enabled: false }
}

interface LocationSessionOptions {
  grantId?: unknown
  movement?: unknown
  deviceBound?: unknown
  sessionVersion?: unknown
  locationPushToken?: unknown
  retryInitialFix?: unknown
}

export async function locationSession(
  db: Firestore, uid: string, authenticatedAt: number, action: unknown, expectedPid: unknown,
  client?: { platform: 'ios' | 'android'; version: string; build: string },
  pushToken?: unknown, options: LocationSessionOptions = {}
) {
  if (action === 'stop') return revokeDuoLocation(db, uid, options.grantId, expectedPid, options.sessionVersion)
  if (action === 'registerLocationPush') {
    const token = options.locationPushToken
    if (client?.platform !== 'ios' || (token !== null && (typeof token !== 'string' || !/^[a-f0-9]{32,512}$/.test(token))) ||
        typeof options.grantId !== 'string') throw new DuoDataError(400, 'Nieprawidłowa sesja lokalizacji.')
    return db.runTransaction(async tx => {
      const member = await membership(db, tx, uid)
      const ref = grantRef(db, uid)
      const grant = (await tx.get(ref)).data()
      if (!member || !grant || member.pid !== expectedPid || grant.pid !== member.pid || grant.profileId !== member.profileId ||
          grant.grantId !== options.grantId || grant.client?.platform !== 'ios' || grant.expires_at.toMillis() <= Date.now()) return { enabled: false }
      tx.update(ref, { locationPushToken: token ?? FieldValue.delete() })
      return { enabled: true }
    })
  }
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
    const sameInstallation = samePair && previous.client?.platform === client?.platform &&
      (options.grantId !== undefined ? previous.grantId === options.grantId : !previous.deviceBound && previous.pushToken === pushToken)
    if (action === 'resume' && (!samePair || previous.expires_at.toMillis() <= Date.now() ||
        (previous.grantId && !sameInstallation))) return { enabled: false }
    const sameDevice = action === 'resume' && sameInstallation
    const deviceBound = Boolean(client && (options.deviceBound === true || (sameDevice && previous.deviceBound)))
    const registeredPushToken = pushToken || (sameDevice ? previous.pushToken : undefined)
    const retainedGrantId = sameDevice ? previous.grantId : undefined
    const grantId = retainedGrantId || (registeredPushToken || deviceBound ? randomBytes(16).toString('hex') : undefined)
    const now = Date.now()
    let issueInitialFix = Boolean(grantId && action === 'start')
    if (retainedGrantId && previous.deviceBound === true && options.grantId === retainedGrantId &&
        options.retryInitialFix === true &&
        !(previous.initialFixExpiresAt > now + initialFixLifetimeMs - initialFixRetryDelayMs)) {
      const fix = (await tx.get(locationRef(db, member.pid, member.profileId))).data()
      issueInitialFix = !(fix?.expires_at?.toMillis?.() > now)
    }
    const initialFixExpiresAt = issueInitialFix ? now + initialFixLifetimeMs : undefined
    const pendingInitialFix = sameDevice && previous.initialFixExpiresAt > now && previous.tokenHash
      ? { tokenHash: previous.tokenHash, initialFixExpiresAt: previous.initialFixExpiresAt } : {}
    const movementToken = grantId && action === 'start' && options.movement === true
      ? `${encodeURIComponent(uid)}.${randomBytes(32).toString('base64url')}` : undefined
    const sessionVersion = sameDevice && previous.sessionVersion || randomBytes(16).toString('hex')
    const movementHash = movementToken ? hash(movementToken) : sameDevice && previous.movementHash
    if (previous && (!samePair || action === 'start')) tx.delete(locationRef(db, previous.pid, previous.profileId))
    tx.set(ref, {
      ...member,
      ...(grantId && deviceBound ? { deviceBound: true } : {}),
      sessionVersion,
      ...(movementHash ? { movementHash } : {}),
      authenticatedAt,
      ...(client ? { client } : {}),
      ...(grantId ? { grantId } : {}),
      ...(registeredPushToken ? { pushToken: registeredPushToken } : {}),
      ...(sameDevice && previous.locationPushToken ? { locationPushToken: previous.locationPushToken } : {}),
      ...(sameDevice && previous.request ? { request: previous.request } : {}),
      ...pendingInitialFix,
      ...(!grantId || initialFixExpiresAt ? { tokenHash: hash(token) } : {}),
      ...(initialFixExpiresAt ? { initialFixExpiresAt } : {}),
      expires_at: new Date(now + (grantId ? onDemandLifetimeMs : lifetimeMs))
    })
    return { enabled: true, token, grantId, initialFixExpiresAt, movementToken, sessionVersion }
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
    const token = typeof grant.pushToken === 'string' && grant.pushToken ? grant.pushToken : undefined
    const locationPushToken = grant.client?.platform === 'ios' && typeof grant.locationPushToken === 'string'
      ? grant.locationPushToken : undefined
    if (!grant.grantId || (!token && !locationPushToken)) return null
    if (grant.request?.sentAt > now - requestCooldownMs) return 'cooldown'
    const expiresAt = now + requestLifetimeMs
    const credential = `${encodeURIComponent(partnerUid)}.${secret}`
    const tokenHash = hash(credential)
    tx.update(ref, { request: { tokenHash, sentAt: now, expiresAt } })
    return { ref, token, tokenHash, grantId: grant.grantId as string,
      locationPushToken, platform: grant.client?.platform, credential, expiresAt }
  })
  if (!delivery || typeof delivery === 'string') return { status: delivery || 'unavailable' }
  const data = { action: 'duo_location_request', grantId: delivery.grantId,
    credential: delivery.credential, expiresAt: String(delivery.expiresAt) }
  try {
    if (delivery.locationPushToken && await sendLocationPush(delivery.locationPushToken, data).catch(() => false)) {
      console.info('[location] request accepted by APNs')
      return { status: 'requested' }
    }
    if (delivery.token) {
      await messaging.send(delivery.platform === 'ios' ? {
        token: delivery.token, data,
        apns: { headers: { 'apns-push-type': 'background', 'apns-priority': '5',
          'apns-collapse-id': 'duo-location-request', 'apns-expiration': String(Math.floor(delivery.expiresAt / 1000)) },
          payload: { aps: { contentAvailable: true } } }
      } : {
        token: delivery.token, data, android: { priority: 'normal', collapseKey: 'duo-location-request', ttl: requestLifetimeMs }
      })
      console.info('[location] request accepted by FCM')
      return { status: 'requested' }
    }
    console.warn('[location] APNs request failed without FCM fallback')
  } catch (error: any) {
    const code = typeof error?.code === 'string' && /^messaging\/[a-z-]+$/.test(error.code) ? error.code : 'unknown'
    console.warn('[location] request delivery failed', code)
  }
  await db.runTransaction(async tx => {
    const grant = (await tx.get(delivery.ref)).data()
    if (grant?.grantId === delivery.grantId && grant.request?.tokenHash === delivery.tokenHash) {
      tx.update(delivery.ref, { request: FieldValue.delete() })
    }
  }).catch(() => { console.warn('[location] failed request cleanup did not complete') })
  return { status: 'unavailable' }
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
    if (grant.grantId && grant.movementHash === expectedHash) return 'movement'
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

  const result = await db.runTransaction(async tx => {
    const grant = (await tx.get(ref)).data()
    const type = uploadType(grant)
    if (!grant || !type) throw fail()
    const member = await membership(db, tx, uid)
    if (member?.pid !== grant.pid || member?.profileId !== grant.profileId) throw fail()
    const target = locationRef(db, grant.pid, grant.profileId)
    const previous = (await tx.get(target)).data()
    if (type === 'movement' && previous) {
      const interval = 15 * 60_000
      if (data.captured_at - previous.captured_at < interval || Date.now() - previous.updated_at.toMillis() < interval) {
        return { type, outcome: 'skipped' as const }
      }
      const rad = Math.PI / 180
      const chord = Math.sin((data.latitude - previous.latitude) * rad / 2) ** 2 +
        Math.cos(data.latitude * rad) * Math.cos(previous.latitude * rad) *
        Math.sin((data.longitude - previous.longitude) * rad / 2) ** 2
      const metres = 12_742_017.6 * Math.asin(Math.sqrt(Math.min(1, chord)))
      if (metres < Math.max(500, data.accuracy, previous.accuracy)) return { type, outcome: 'skipped' as const }
    }
    const now = Date.now()
    if (previous && (previous.captured_at >= data.captured_at ||
        (previous.expires_at.toMillis() > now && now - previous.updated_at.toMillis() < 12_000))) {
      return { type, outcome: 'skipped' as const }
    }
    if (type === 'initial') tx.update(ref, { tokenHash: FieldValue.delete(), initialFixExpiresAt: FieldValue.delete() })
    if (type === 'requested') tx.update(ref, { 'request.tokenHash': FieldValue.delete() })
    tx.set(target, { ...data, ...(grant.sessionVersion ? { sessionVersion: grant.sessionVersion } : {}), updated_at: new Date(now), expires_at: new Date(now + maxAgeMs) })
    if (type === 'initial' || !previous || previous.expires_at.toMillis() <= now) {
      tx.set(db.collection('partnership_locations').doc(grant.pid), { initial_fix_revision: FieldValue.increment(1) }, { merge: true })
    }
    if (grant.expires_at.toMillis() - now < maxAgeMs) {
      tx.update(ref, { expires_at: new Date(now + (grant.grantId ? onDemandLifetimeMs : lifetimeMs)) })
    }
    return { type, outcome: 'saved' as const }
  })
  if (result.type === 'initial' || result.type === 'requested') {
    console.info('[location] upload', result.type, result.outcome)
  }
  return { success: true, outcome: result.outcome }
}

export function removeDuoLocationForPair(db: Firestore, tx: Transaction, uid: string, pid: string, profileId: string) {
  tx.delete(grantRef(db, uid))
  tx.delete(locationRef(db, pid, profileId))
}
