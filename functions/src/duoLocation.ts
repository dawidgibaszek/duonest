import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { FieldValue, type DocumentData, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { Auth } from 'firebase-admin/auth'
import type { Messaging } from 'firebase-admin/messaging'
import { DuoDataError } from './partnershipAccess'
import { sendLocationPush } from './pushCore'
import { isNativeVersionAllowed } from './clientAccess'

const sessionLifetimeMs = 60 * 60_000
const continuousSessionEnd = 253402300799000
const maxSessionRequests = 6
const maxAutomaticRequests = 4
const configuredCooldownSeconds = Number(process.env.DUO_LOCATION_REQUEST_COOLDOWN_SECONDS)
const requestCooldownMs = Number.isInteger(configuredCooldownSeconds) && configuredCooldownSeconds >= 60 && configuredCooldownSeconds <= 300
  ? configuredCooldownSeconds * 1000 : 120_000
const requestLifetimeMs = 90_000
const mapFreshnessMs = 5 * 60_000
const widgetFreshnessMs = 14 * 60_000
const widgetFixMaxAgeMs = 2 * 60_000
const captureClockToleranceMs = 30_000
const initialFixLifetimeMs = 5 * 60_000
const initialFixRetryDelayMs = 40_000
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const grantRef = (db: Firestore, uid: string) => db.collection('location_grants').doc(uid)
const locationRef = (db: Firestore, pid: string, profileId: string) =>
  db.collection('partnership_locations').doc(pid).collection('location_fixes').doc(profileId)
const requestStatusRef = (db: Firestore, pid: string, profileId: string) =>
  db.collection('partnership_locations').doc(pid).collection('location_requests').doc(profileId)

type SharingMode = 'hourly' | 'continuous'
type RequestFailure = 'permission-denied' | 'services-disabled' | 'unavailable' | 'timeout'
type RequestStatus = 'pending' | 'completed' | RequestFailure
export type LocationRequestSource = 'manual' | 'map' | 'widget'
type RequestBudgetEntry = { requestId: string; sentAt: number; source: LocationRequestSource }

function sharingMode(grant: DocumentData | undefined): SharingMode {
  return grant?.sharingMode === 'continuous' ? 'continuous' : 'hourly'
}

function deviceSecretMatches(grant: DocumentData, secret: unknown) {
  const expected = grant.deviceSecretHash
  return typeof secret === 'string' && /^[\w-]{43}$/.test(secret) &&
    typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected) &&
    timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash(secret), 'hex'))
}

interface LocationRequest {
  requestId: string
  expiresAt: number
  sentAt: number
  status: RequestStatus
  source?: LocationRequestSource
  tokenHash?: string
}

function setRequestStatus(tx: Transaction, ref: DocumentReference, request: LocationRequest, sessionVersion: string) {
  tx.set(ref, { requestId: request.requestId, status: request.status, expiresAt: request.expiresAt, sessionVersion })
}

// An explicit start is required for grants that were dormant during the encrypted rollout.
export function isCurrentLocationSession(version: unknown): version is string {
  return typeof version === 'string' && /^v3-[a-f0-9]{32}$/.test(version)
}

export function grantExpiresAt(grant: DocumentData | undefined): number {
  if (!grant || !Number.isSafeInteger(grant.sessionExpiresAt) || !isCurrentLocationSession(grant.sessionVersion)) return 0
  return Math.min(grant.sessionExpiresAt, grant.expires_at?.toMillis?.() ?? 0)
}

export function locationFixExpiresAt(grant: DocumentData | undefined, fix: DocumentData | undefined): number {
  if (!grant || !fix || fix.sessionVersion !== grant.sessionVersion || fix.sessionExpiresAt !== grant.sessionExpiresAt) return 0
  return Math.min(grantExpiresAt(grant), fix.expires_at?.toMillis?.() ?? 0)
}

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
  const partnerId = pair.get('partner1_id') === profileId ? pair.get('partner2_id') : pair.get('partner1_id')
  return { pid, profileId, partnerId }
}

export async function revokeDuoLocation(db: Firestore, uid: string, expectedGrant?: unknown, expectedPid?: unknown, expectedVersion?: unknown) {
  await db.runTransaction(async tx => {
    const ref = grantRef(db, uid)
    const grant = (await tx.get(ref)).data()
    if (expectedVersion !== undefined && expectedVersion !== grant?.sessionVersion) return
    if (expectedGrant !== undefined && grant?.grantId !== expectedGrant) return
    if (expectedPid !== undefined && grant?.pid !== expectedPid) return
    if (grant) {
      tx.delete(locationRef(db, grant.pid, grant.profileId))
      tx.delete(requestStatusRef(db, grant.pid, grant.profileId))
    }
    tx.delete(ref)
  })
  return { enabled: false }
}

interface LocationSessionOptions {
  grantId?: unknown
  deviceBound?: unknown
  sessionVersion?: unknown
  locationPushToken?: unknown
  retryInitialFix?: unknown
  sharingMode?: unknown
  deviceSecret?: unknown
}

export async function locationSession(
  db: Firestore, uid: string, authenticatedAt: number, action: unknown, expectedPid: unknown,
  client?: { platform: 'ios' | 'android'; version: string; build: string },
  pushToken?: unknown, options: LocationSessionOptions = {}
) {
  if (action === 'stop') return revokeDuoLocation(db, uid, options.grantId, expectedPid, options.sessionVersion)
  if (action === 'status') {
    return db.runTransaction(async tx => {
      const member = await membership(db, tx, uid)
      if (!member || member.pid !== expectedPid) throw new DuoDataError(403, 'Brak aktywnej pary.')
      const grant = (await tx.get(grantRef(db, uid))).data()
      if (!grant || grant.pid !== member.pid || grant.profileId !== member.profileId || grantExpiresAt(grant) <= Date.now()) {
        return { enabled: false }
      }
      return { enabled: true, sessionVersion: grant.sessionVersion, sessionExpiresAt: grant.sessionExpiresAt, sharingMode: sharingMode(grant) }
    }, { readOnly: true })
  }
  if (action === 'registerLocationPush') {
    const token = options.locationPushToken
    if (client?.platform !== 'ios' || (token !== null && (typeof token !== 'string' || !/^[a-f0-9]{32,512}$/.test(token))) ||
        typeof options.grantId !== 'string') throw new DuoDataError(400, 'Nieprawidłowa sesja lokalizacji.')
    return db.runTransaction(async tx => {
      const member = await membership(db, tx, uid)
      const ref = grantRef(db, uid)
      const grant = (await tx.get(ref)).data()
      if (!member || !grant || member.pid !== expectedPid || grant.pid !== member.pid || grant.profileId !== member.profileId ||
          grant.grantId !== options.grantId || grant.client?.platform !== 'ios' || grantExpiresAt(grant) <= Date.now()) return { enabled: false }
      const mode = sharingMode(grant)
      if (mode === 'continuous' && !deviceSecretMatches(grant, options.deviceSecret)) return { enabled: false }
      tx.update(ref, { locationPushToken: token ?? FieldValue.delete() })
      return { enabled: true, sharingMode: mode }
    })
  }
  if (action !== 'start' && action !== 'resume') throw new DuoDataError(400, 'Nieprawidłowe ustawienie lokalizacji.')
  if (action === 'start' && options.sharingMode === 'continuous' && !client) {
    throw new DuoDataError(403, 'Ciągłe udostępnianie lokalizacji wymaga aplikacji mobilnej.')
  }
  if (client && (client.version.length > 32 || client.build.length > 32)) {
    throw new DuoDataError(400, 'Nieprawidłowa wersja aplikacji.')
  }
  if (pushToken !== undefined && (!client || typeof pushToken !== 'string' || !/^\S{20,4096}$/.test(pushToken))) {
    throw new DuoDataError(400, 'Nie udało się zarejestrować telefonu do udostępniania lokalizacji.')
  }
  const token = `${encodeURIComponent(uid)}.${randomBytes(32).toString('base64url')}`
  const deviceSecret = action === 'start' && options.sharingMode === 'continuous' ? randomBytes(32).toString('base64url') : undefined
  return db.runTransaction(async tx => {
    const member = await membership(db, tx, uid)
    if (!member || member.pid !== expectedPid) throw new DuoDataError(403, 'Brak aktywnej pary.')
    const ref = grantRef(db, uid)
    const previous = (await tx.get(ref)).data()
    const samePair = previous?.pid === member.pid && previous?.profileId === member.profileId
    const resumed = action === 'resume' ? previous : undefined
    const mode: SharingMode = deviceSecret ? 'continuous' : sharingMode(resumed)
    if (action === 'resume' && (!resumed || !samePair || grantExpiresAt(resumed) <= Date.now() ||
        resumed.client?.platform !== client?.platform ||
        (mode === 'continuous'
          ? resumed.grantId !== options.grantId || !deviceSecretMatches(resumed, options.deviceSecret)
          : options.grantId !== undefined ? resumed.grantId !== options.grantId : resumed.deviceBound || resumed.pushToken !== pushToken))) {
      return { enabled: false }
    }
    const deviceBound = mode === 'continuous' || Boolean(client && (options.deviceBound === true || resumed?.deviceBound))
    const registeredPushToken = pushToken || resumed?.pushToken
    const retainedGrantId = resumed?.grantId
    const grantId = retainedGrantId || (registeredPushToken || deviceBound ? randomBytes(16).toString('hex') : undefined)
    const target = locationRef(db, member.pid, member.profileId)
    const retryInitialFix = retainedGrantId && resumed?.deviceBound === true && options.grantId === retainedGrantId &&
      options.retryInitialFix === true && !(resumed.initialFixIssuedAt > Date.now() - initialFixRetryDelayMs)
    const fix = retryInitialFix ? (await tx.get(target)).data() : undefined
    const now = Date.now()
    const expiresAt = resumed ? grantExpiresAt(resumed) : mode === 'continuous' ? continuousSessionEnd : now + sessionLifetimeMs
    if (expiresAt <= now) return { enabled: false }
    const sessionExpiresAt = resumed?.sessionExpiresAt ?? expiresAt
    const sessionVersion = resumed?.sessionVersion ?? ('v3-' + randomBytes(16).toString('hex'))
    const issueInitialFix = action === 'start' || (retryInitialFix && locationFixExpiresAt(resumed, fix) <= now)
    const initialFixExpiresAt = issueInitialFix ? Math.min(now + initialFixLifetimeMs, expiresAt) : undefined
    const pendingInitialFix = resumed?.initialFixExpiresAt > now && resumed.tokenHash
      ? { tokenHash: resumed.tokenHash, initialFixExpiresAt: resumed.initialFixExpiresAt, initialFixIssuedAt: resumed.initialFixIssuedAt } : {}
    if (action === 'start') {
      if (previous && !samePair) {
        tx.delete(locationRef(db, previous.pid, previous.profileId))
        tx.delete(requestStatusRef(db, previous.pid, previous.profileId))
      }
      tx.delete(target)
      tx.delete(requestStatusRef(db, member.pid, member.profileId))
    }
    const requestHistory = mode === 'continuous' && samePair && isCurrentLocationSession(previous.sessionVersion) &&
      sharingMode(previous) === 'continuous' ? previous : resumed
    tx.set(ref, {
      pid: member.pid, profileId: member.profileId,
      ...(grantId && deviceBound ? { deviceBound: true } : {}),
      sharingMode: mode,
      ...(deviceSecret ? { deviceSecretHash: hash(deviceSecret) } : resumed?.deviceSecretHash ? { deviceSecretHash: resumed.deviceSecretHash } : {}),
      sessionVersion,
      sessionExpiresAt,
      authenticatedAt,
      ...(client ? { client } : {}),
      ...(grantId ? { grantId } : {}),
      ...(registeredPushToken ? { pushToken: registeredPushToken } : {}),
      ...(resumed?.locationPushToken ? { locationPushToken: resumed.locationPushToken } : {}),
      ...(resumed?.request ? { request: resumed.request } : {}),
      ...(requestHistory?.requestBudget ? { requestBudget: requestHistory.requestBudget } : {}),
      ...(requestHistory?.widgetRequestAttemptedAt ? { widgetRequestAttemptedAt: requestHistory.widgetRequestAttemptedAt } : {}),
      ...pendingInitialFix,
      ...(initialFixExpiresAt ? { tokenHash: hash(token), initialFixExpiresAt, initialFixIssuedAt: now } : {}),
      expires_at: resumed?.expires_at ?? new Date(expiresAt)
    })
    return { enabled: true, sharingMode: mode, token, grantId, initialFixExpiresAt, sessionVersion, sessionExpiresAt, deviceSecret }
  })
}

export async function requestDuoLocation(
  db: Firestore, messaging: Messaging, uid: string, expectedPid: unknown,
  source: LocationRequestSource = 'manual', widgetAccessRef?: DocumentReference
) {
  if (source !== 'manual' && source !== 'map' && source !== 'widget') throw new DuoDataError(400, 'Nieprawidłowe źródło żądania lokalizacji.')
  const requestId = randomBytes(16).toString('hex')
  const delivery = await db.runTransaction(async tx => {
    const member = await membership(db, tx, uid)
    if (!member || member.pid !== expectedPid) throw new DuoDataError(403, 'Brak aktywnej pary.')
    const { partnerId } = member
    if (typeof partnerId !== 'string' || !partnerId || partnerId.includes('/') || partnerId === member.profileId) return { status: 'unavailable' } as const
    const partner = await tx.get(db.collection('profiles').doc(partnerId))
    const partnerUid = partner.get('auth_user_id')
    if (typeof partnerUid !== 'string' || !partnerUid || partnerUid.includes('/') || partnerUid === uid ||
        partner.get('partnership_id') !== member.pid) return { status: 'unavailable' } as const

    const ref = grantRef(db, partnerUid)
    const [recipient, grantDoc, fixDoc, widgetDoc] = await Promise.all([
      tx.get(db.collection('members').doc(partnerUid)),
      tx.get(ref),
      tx.get(locationRef(db, member.pid, partnerId)),
      widgetAccessRef ? tx.get(widgetAccessRef) : undefined
    ])
    if (recipient.get('partnership_id') !== member.pid || recipient.get('profile_id') !== partnerId) {
      return { status: 'unavailable' } as const
    }
    const now = Date.now()
    const widget = widgetDoc?.data()
    if (widgetAccessRef && (!widget || widget.uid !== uid || widget.partnershipId !== member.pid || widget.locationConsentVersion !== 3 ||
        !Number.isSafeInteger(widget.widgetLocationActiveUntil) || widget.widgetLocationActiveUntil <= now ||
        (widget.expires_at?.toMillis?.() ?? 0) <= now)) return { status: 'unavailable' } as const

    const grant = grantDoc.data()
    const sessionEnd = grantExpiresAt(grant)
    if (!grant || grant.pid !== member.pid || grant.profileId !== partnerId || sessionEnd <= now) return { status: 'sharing-disabled' } as const
    if (sharingMode(grant) !== 'continuous' || !grant.deviceSecretHash || typeof grant.grantId !== 'string') {
      return { status: 'unavailable' } as const
    }
    const token = typeof grant.pushToken === 'string' && grant.pushToken ? grant.pushToken : undefined
    const locationPushToken = grant.client?.platform === 'ios' && typeof grant.locationPushToken === 'string'
      ? grant.locationPushToken : undefined
    const history: RequestBudgetEntry[] = (grant.requestBudget ?? []).filter((entry: RequestBudgetEntry) => entry.sentAt > now - sessionLifetimeMs)
    const nextRequestAt = (widgetAttemptedAt: number) => {
      const lastSentAt = history[history.length - 1]?.sentAt ?? 0
      const budgetResetsAt = history.length >= maxSessionRequests ? history[0].sentAt + sessionLifetimeMs : 0
      const automatic = history.filter(entry => entry.source !== 'manual')
      const automaticResetsAt = source !== 'manual' && automatic.length >= maxAutomaticRequests
        ? automatic[0].sentAt + sessionLifetimeMs : 0
      const widgetReadyAt = source === 'widget' ? widgetAttemptedAt + widgetFreshnessMs : 0
      return Math.min(Math.max(lastSentAt + requestCooldownMs, budgetResetsAt, automaticResetsAt, widgetReadyAt), sessionEnd)
    }
    const widgetAttemptedAt = grant.widgetRequestAttemptedAt ?? 0
    const retryAt = nextRequestAt(widgetAttemptedAt)
    const previous: LocationRequest | undefined = grant.request
    if (previous?.status === 'pending' && previous.expiresAt > now) {
      return { status: 'pending', requestId: previous.requestId, expiresAt: previous.expiresAt, retryAt } as const
    }

    const fix = fixDoc.data()
    const freshness = source === 'map' ? mapFreshnessMs : widgetFreshnessMs
    const recent = source !== 'manual' && fix && locationFixExpiresAt(grant, fix) > now && fix.captured_at > now - freshness
    const firstFixUntil = Math.min(grant.initialFixIssuedAt + initialFixRetryDelayMs, sessionEnd)
    if (!recent && grant.deviceBound && grant.tokenHash && firstFixUntil > now && firstFixUntil > retryAt) {
      return { status: 'cooldown', retryAt: firstFixUntil, firstFix: true } as const
    }
    if (recent || (!token && !locationPushToken) || retryAt > now) {
      if (previous?.status === 'pending') finishRequest(tx, db, ref, grant, 'timeout')
      if (recent) return { status: 'recent' } as const
      if (!token && !locationPushToken) return { status: 'unavailable' } as const
      return { status: 'cooldown', retryAt } as const
    }

    const expiresAt = Math.min(now + requestLifetimeMs, sessionEnd)
    const request: LocationRequest = { requestId, sentAt: now, expiresAt, source, status: 'pending' }
    const statusRef = requestStatusRef(db, member.pid, partnerId)
    history.push({ requestId, sentAt: now, source })
    tx.update(ref, { request, requestBudget: history, ...(source === 'widget' ? { widgetRequestAttemptedAt: now } : {}) })
    setRequestStatus(tx, statusRef, request, grant.sessionVersion)
    return { ref, statusRef, token, grantId: grant.grantId, locationPushToken, platform: grant.client?.platform,
      expiresAt, retryAt: nextRequestAt(source === 'widget' ? now : widgetAttemptedAt) }
  })
  if ('status' in delivery) return delivery
  const { grantId, expiresAt, retryAt } = delivery
  const requested = { status: 'requested', requestId, expiresAt, retryAt } as const
  const data = { action: 'duo_location_request', requestId, expiresAt: String(expiresAt) }
  try {
    if (delivery.locationPushToken && expiresAt > Date.now() &&
        await sendLocationPush(delivery.locationPushToken, data).catch(() => false)) {
      console.info('[location] request accepted by APNs')
      return requested
    }
    const ttl = expiresAt - Date.now()
    if (delivery.token && ttl > 0) {
      await messaging.send(delivery.platform === 'ios' ? {
        token: delivery.token, data,
        apns: { headers: { 'apns-push-type': 'background', 'apns-priority': '5',
          'apns-collapse-id': 'duo-location-request', 'apns-expiration': String(Math.floor(expiresAt / 1000)) },
          payload: { aps: { contentAvailable: true } } }
      } : {
        token: delivery.token, data, android: { priority: 'normal', collapseKey: 'duo-location-request', ttl }
      })
      console.info('[location] request accepted by FCM')
      return requested
    }
  } catch (error: any) {
    const code = typeof error?.code === 'string' && /^messaging\/[a-z-]+$/.test(error.code) ? error.code : 'unknown'
    console.warn('[location] request delivery failed', code)
  }
  const claimed = await db.runTransaction(async tx => {
    const grant = (await tx.get(delivery.ref)).data()
    if (!grant || grant.grantId !== grantId || grant.request?.requestId !== requestId) return false
    // A claim or response confirms delivery even if the provider reports failure.
    if (grant.request.tokenHash || grant.request.status === 'completed' ||
        (grant.request.status !== 'pending' && grant.request.status !== 'timeout')) return true
    if (grant.request.status !== 'pending') return false
    const { sentAt } = grant.request
    const request: LocationRequest = { requestId, sentAt, expiresAt, status: expiresAt > Date.now() ? 'unavailable' : 'timeout' }
    tx.update(delivery.ref, { request })
    setRequestStatus(tx, delivery.statusRef, request, grant.sessionVersion)
    return false
  }).catch(() => {
    console.warn('[location] failed request cleanup did not complete')
    return false
  })
  return claimed ? requested : { status: 'unavailable' } as const
}

function locationAuthorization(header: string) {
  const token = /^Bearer (\S{1,1600})$/i.exec(header)?.[1]
  if (!token) throw invalidLocationSession()
  const separator = token.lastIndexOf('.')
  const secret = token.slice(separator + 1)
  if (separator < 1 || !/^[\w-]{43}$/.test(secret)) throw invalidLocationSession()
  let uid: string
  try { uid = decodeURIComponent(token.slice(0, separator)) } catch { throw invalidLocationSession() }
  if (!uid || uid.length > 128 || uid.includes('/')) throw invalidLocationSession()
  return { uid, token, secret }
}

function invalidLocationSession() {
  return new DuoDataError(401, 'Sesja udostępniania wygasła.')
}

async function locationIdentity(auth: Auth, uid: string, grant: DocumentData) {
  const client = grant.client
  if (process.env.DUO_APP_CHECK_ENFORCE === 'true' && (
    !['ios', 'android'].includes(client?.platform) ||
    !await isNativeVersionAllowed(client.platform, client.version, client.build)
  )) throw invalidLocationSession()
  const user = await auth.getUser(uid).catch(error => {
    if (error?.code === 'auth/user-not-found') return null
    throw error
  })
  const tokensValidAfter = Date.parse(user?.tokensValidAfterTime ?? '') || 0
  if (!user || user.disabled || !Number.isFinite(grant.authenticatedAt) || tokensValidAfter > grant.authenticatedAt) {
    throw invalidLocationSession()
  }
  return tokensValidAfter
}

export async function claimDuoLocation(db: Firestore, auth: Auth, header: string, body: Record<string, unknown>) {
  const { uid, secret } = locationAuthorization(header)
  const { grantId, requestId } = body
  if (typeof grantId !== 'string' || !/^[a-f0-9]{32}$/.test(grantId) ||
      typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId)) throw invalidLocationSession()
  const ref = grantRef(db, uid)
  const currentGrant = (await ref.get()).data()
  const canClaim = (grant: DocumentData | undefined) => grant && sharingMode(grant) === 'continuous' &&
    grant.grantId === grantId && grant.request?.requestId === requestId && grant.request.status === 'pending' &&
    deviceSecretMatches(grant, secret)
  if (!currentGrant || !canClaim(currentGrant) || grantExpiresAt(currentGrant) <= Date.now()) throw invalidLocationSession()
  const tokensValidAfter = await locationIdentity(auth, uid, currentGrant)
  const credential = `${encodeURIComponent(uid)}.${createHmac('sha256', secret)
    .update(JSON.stringify(['duo-location-upload', uid, grantId, requestId])).digest('base64url')}`
  const result = await db.runTransaction(async tx => {
    const grant = (await tx.get(ref)).data()
    if (!grant || !canClaim(grant) || grant.sessionVersion !== currentGrant.sessionVersion ||
        tokensValidAfter > grant.authenticatedAt) throw invalidLocationSession()
    const member = await membership(db, tx, uid)
    const now = Date.now()
    if (member?.pid !== grant.pid || member?.profileId !== grant.profileId ||
        grantExpiresAt(grant) <= now) throw invalidLocationSession()
    const request: LocationRequest = grant.request
    if (request.expiresAt <= now) {
      finishRequest(tx, db, ref, grant, 'timeout')
      return null
    }
    if (!request.tokenHash) tx.update(ref, { 'request.tokenHash': hash(credential) })
    return {
      credential,
      expiresAt: request.expiresAt,
      ...(request.source === 'widget' ? { lowPower: true } : {})
    }
  })
  if (!result) throw invalidLocationSession()
  return result
}

function position(body: Record<string, unknown>, now: number, earliest: number) {
  const { latitude, longitude, accuracy, captured_at, battery_percent } = body
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 50_000 ||
      typeof captured_at !== 'number' || !Number.isFinite(captured_at) ||
      captured_at < earliest || captured_at > now + captureClockToleranceMs) {
    throw new DuoDataError(400, 'Nieprawidłowy odczyt lokalizacji.')
  }
  const fields = ['street', 'number', 'city', 'country'] as const
  const source = body.address as Record<string, unknown> | undefined
  const address = Object.fromEntries(fields.map(field => {
    const value = source?.[field]
    return [field, typeof value === 'string' ? value.trim().slice(0, 100) : '']
  }))
  const battery = typeof battery_percent === 'number' && Number.isInteger(battery_percent) &&
    battery_percent >= 0 && battery_percent <= 100
    ? { battery_percent }
    : {}
  return { latitude, longitude, accuracy, captured_at, address, ...battery }
}

export async function publishDuoLocation(db: Firestore, auth: Auth, header: string, body: Record<string, unknown>) {
  const { uid, token } = locationAuthorization(header)
  const ref = grantRef(db, uid)
  const expectedHash = hash(token)
  const currentGrant = (await ref.get()).data()
  const uploadType = (grant: DocumentData | undefined, now: number) => {
    if (!grant || grantExpiresAt(grant) <= now) return
    if (grant.tokenHash === expectedHash && grant.initialFixExpiresAt > now) return 'initial'
    if (grant.grantId && grant.request?.tokenHash === expectedHash && grant.request.expiresAt > now &&
        (sharingMode(grant) === 'hourly' || grant.request.status === 'pending')) return 'requested'
  }
  if (!currentGrant || !uploadType(currentGrant, Date.now())) throw invalidLocationSession()
  const tokensValidAfter = await locationIdentity(auth, uid, currentGrant)

  const result = await db.runTransaction(async tx => {
    const grant = (await tx.get(ref)).data()
    if (!grant || grant.sessionVersion !== currentGrant.sessionVersion || tokensValidAfter > grant.authenticatedAt) throw invalidLocationSession()
    const member = await membership(db, tx, uid)
    if (member?.pid !== grant.pid || member?.profileId !== grant.profileId) throw invalidLocationSession()
    const target = locationRef(db, grant.pid, grant.profileId)
    const previous = (await tx.get(target)).data()
    const now = Date.now()
    const type = uploadType(grant, now)
    if (!type) throw invalidLocationSession()
    const continuousRequest = type === 'requested' && sharingMode(grant) === 'continuous'
    const failure = body.locationStatus
    if (failure !== undefined) {
      if (!continuousRequest ||
          (failure !== 'permission-denied' && failure !== 'services-disabled' && failure !== 'unavailable' && failure !== 'timeout') ||
          ['latitude', 'longitude', 'accuracy', 'address'].some(key => key in body)) {
        throw new DuoDataError(400, 'Nieprawidłowy status lokalizacji.')
      }
      finishRequest(tx, db, ref, grant, failure)
      return { type, outcome: 'saved' as const }
    }
    const request: LocationRequest | undefined = continuousRequest ? grant.request : undefined
    const earliest = request?.source === 'widget'
      ? now - widgetFixMaxAgeMs
      : request ? request.sentAt - captureClockToleranceMs : now - initialFixLifetimeMs
    const data = position(body, now, earliest)
    const hasVisibleFix = previous && locationFixExpiresAt(grant, previous) > now
    if (type === 'initial') tx.update(ref, {
      tokenHash: FieldValue.delete(), initialFixExpiresAt: FieldValue.delete(), initialFixIssuedAt: FieldValue.delete()
    })
    if (hasVisibleFix && (previous.captured_at >= data.captured_at ||
        (!continuousRequest && now - previous.updated_at.toMillis() < 12_000))) {
      if (continuousRequest) finishRequest(tx, db, ref, grant, 'completed')
      return { type, outcome: 'skipped' as const }
    }
    // A slow first fix can arrive after a push was sent but before the phone claims it.
    // A new measurement already satisfies the request, so avoid starting GPS a second time.
    const pending = grant.request
    const fulfillsPending = type === 'initial' && sharingMode(grant) === 'continuous' &&
      pending?.status === 'pending' && !pending.tokenHash && pending.expiresAt > now && data.captured_at >= pending.sentAt
    if (continuousRequest || fulfillsPending) finishRequest(tx, db, ref, grant, 'completed')
    else if (type === 'requested') {
      tx.update(ref, {
        'request.tokenHash': FieldValue.delete(),
        requestBudget: (grant.requestBudget ?? []).map((id: string) => id === expectedHash ? 'consumed' : id)
      })
    }
    tx.set(target, {
      ...data,
      sessionVersion: grant.sessionVersion,
      sessionExpiresAt: grant.sessionExpiresAt,
      updated_at: new Date(now),
      expires_at: new Date(grantExpiresAt(grant))
    })
    if (type === 'initial' || !hasVisibleFix) {
      tx.set(db.collection('partnership_locations').doc(grant.pid), { initial_fix_revision: FieldValue.increment(1) }, { merge: true })
    }
    return { type, outcome: 'saved' as const }
  })
  console.info('[location] upload', result.type, result.outcome)
  return { success: true, outcome: result.outcome }
}

function finishRequest(tx: Transaction, db: Firestore, ref: DocumentReference, grant: DocumentData, status: RequestStatus) {
  const { requestId, sentAt, expiresAt } = grant.request
  const request: LocationRequest = { requestId, sentAt, expiresAt, status }
  tx.update(ref, { request })
  setRequestStatus(tx, requestStatusRef(db, grant.pid, grant.profileId), request, grant.sessionVersion)
}

export function removeDuoLocationForPair(db: Firestore, tx: Transaction, uid: string, pid: string, profileId: string) {
  tx.delete(grantRef(db, uid))
  tx.delete(locationRef(db, pid, profileId))
  tx.delete(requestStatusRef(db, pid, profileId))
}
