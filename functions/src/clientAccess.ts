import type { RequestHandler } from 'express'
import { getAppCheck } from 'firebase-admin/app-check'
import { getRemoteConfig } from 'firebase-admin/remote-config'
import { compareAppVersions, needsAppUpdate } from './appVersion'

const IOS_APP_ID = '1:273218538953:ios:1efc6d10056bb9b466ec18'
const ANDROID_APP_ID = '1:273218538953:android:a3688a7d49847f3a66ec18'
const WEB_APP_ID = '1:273218538953:web:f8daf30bf01ae40a66ec18'
const POLICY_TTL = 60_000

interface PlatformVersionPolicy {
  version: string
  build: string
}

let policy: { expiresAt: number; ios: PlatformVersionPolicy; android: PlatformVersionPolicy } | undefined
let policyFetch: Promise<NonNullable<typeof policy>> | undefined

function getClientAccessPolicy() {
  if (policy && policy.expiresAt > Date.now()) return Promise.resolve(policy)
  policyFetch ??= getRemoteConfig().getTemplate().then(template => {
    const parameters = Object.assign({}, ...Object.values(template.parameterGroups ?? {}).map(group => group.parameters), template.parameters)
    const getDefault = (key: string) => parameters[key]?.defaultValue?.value?.trim() ?? ''
    const iosVersion = getDefault('ios_minimum_version')
    const iosBuild = getDefault('ios_minimum_build')
    const androidVersion = getDefault('android_minimum_version')
    const androidBuild = getDefault('android_minimum_build')
    if ((iosVersion && compareAppVersions(iosVersion, iosVersion) === null) ||
      (iosBuild && compareAppVersions(iosBuild, iosBuild) === null) ||
      (androidVersion && compareAppVersions(androidVersion, androidVersion) === null) ||
      (androidBuild && compareAppVersions(androidBuild, androidBuild) === null)) {
      throw new Error('Invalid app version policy')
    }

    return policy = {
      expiresAt: Date.now() + POLICY_TTL,
      ios: { version: iosVersion, build: iosBuild },
      android: { version: androidVersion, build: androidBuild }
    }
  }).finally(() => { policyFetch = undefined })
  return policyFetch
}

export async function isNativeVersionAllowed(platform: 'ios' | 'android', version: string, build: string) {
  const minimum = (await getClientAccessPolicy())[platform]
  return !minimum.version || (
    compareAppVersions(version, version) !== null &&
    (!minimum.build || compareAppVersions(version, minimum.version) !== 0 || compareAppVersions(build, build) !== null) &&
    !needsAppUpdate({ version, build }, minimum.version, minimum.build)
  )
}

export async function isWidgetVersionAllowed(platform: 'ios' | 'android', version: string, build: string) {
  if (process.env.DUO_APP_CHECK_ENFORCE !== 'true') return true
  const minimum = (await getClientAccessPolicy())[platform]
  return (!minimum.version || !minimum.build || compareAppVersions(build, build) !== null)
    && isNativeVersionAllowed(platform, version, build)
}

export const requireDuoClient: RequestHandler = async (req, res, next) => {
  // The browser-only admin router validates its own password session and role.
  if (/^\/api\/admin(?:\/|$)/i.test(req.path)) return next()
  // Calendar feeds and widgets authenticate with their own scoped credentials.
  if (req.path === '/api/calendar/feed' && (req.method === 'GET' || req.method === 'HEAD')) return next()
  if (req.method === 'GET' && ['/api/widget/doodle', '/api/widget/location', '/api/widget/pet'].includes(req.path)) return next()
  if (req.method === 'POST' && req.path === '/api/widget/location/subscription') return next()
  if (req.method === 'DELETE' && req.path === '/api/widget/session') return next()
  const enforce = process.env.DUO_APP_CHECK_ENFORCE === 'true'
  const locationHistory = req.method === 'POST' && /^\/api\/location\/history\/?$/i.test(req.path)
  if (!enforce && !locationHistory && process.env.DUO_APP_CHECK_MONITOR !== 'true') return next()

  const rejectClient = (error: string) => {
    if (enforce) return res.status(403).json({ error })
    console.warn('[app-check]', error)
    return next()
  }

  let appId: string
  try {
    const token = req.get('X-Firebase-AppCheck')
    if (!token) return rejectClient('app_attestation_required')
    const verified = await getAppCheck().verifyToken(token)
    appId = verified.appId
  } catch {
    return rejectClient('invalid_app_attestation')
  }

  const isWebClient = appId === (process.env.DUO_WEB_APP_ID?.trim() || WEB_APP_ID)
  if (isWebClient) return next()
  const isIosClient = appId === IOS_APP_ID
  const isAndroidClient = appId === (process.env.DUO_ANDROID_APP_ID?.trim() || ANDROID_APP_ID)

  if (!isIosClient && !isAndroidClient) return rejectClient('unauthorized_app')
  res.locals.duoPlatform = isAndroidClient ? 'android' : 'ios'
  if (!enforce) return next()

  try {
    const version = req.get('X-DuoNest-Version') ?? ''
    const build = req.get('X-DuoNest-Build') ?? ''
    // Version headers are used for compatibility only, after verifying the app identity.
    if (!await isNativeVersionAllowed(res.locals.duoPlatform, version, build)) return res.status(426).json({ error: 'update_required', message: 'Zaktualizuj DuoNest, aby dalej korzystać z aplikacji.' })
  } catch (error) {
    console.error('[client-access] Unable to refresh version policy', (error as { code?: string })?.code)
    return res.status(503).json({ error: 'version_policy_unavailable' })
  }
  return next()
}
