import { Router, type Request, type RequestHandler, type Response } from 'express'
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { publishReleaseSettings, readAdminDashboard, readAdminHistory, readReleaseSettings, validateReleaseSettings } from './adminDashboard'
import { analyticsConfigured, parseAnalyticsFilters, readAnalytics, readRealtimeAnalytics } from './adminAnalytics'
import { changeAllPetWardrobeGrants, changePetWardrobeGrant, deletePetWardrobeItem, listPetWardrobe, readPetWardrobeGrants, savePetWardrobeItem } from './petWardrobeMutations'
import { listPetWardrobeAccounts, listPetWardrobePairs } from './petWardrobeAccounts'
import { legacyPetWardrobeCatalog, legacyPetWardrobeItem, legacyPetWardrobeItems, legacyPetWardrobeRendering } from './petWardrobeAssets'
import { documentId, DuoDataError } from './partnershipAccess'
import { deletePetFood, listPetFood, savePetFood } from './petFoodCatalog'
import { listPetSpecies } from './petSpecies'
import { listCommunityReports, reviewCommunityReport } from './communityModeration'

const ADMIN_ORIGIN = 'https://duonestapp.pl'
const SESSION_COOKIE = '__session'
const SESSION_DURATION = 60 * 60_000
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/admin' } as const
const ADMIN_PROVIDERS = new Set(['password', 'google.com', 'apple.com'])
const INVALID_SESSION_CODES = new Set([
  'auth/argument-error', 'auth/invalid-argument', 'auth/invalid-session-cookie',
  'auth/session-cookie-expired', 'auth/session-cookie-revoked', 'auth/user-disabled', 'auth/user-not-found'
])

function readSessionCookie(req: Request) {
  const cookie = req.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(SESSION_COOKIE + '='))
  const token = cookie?.slice(SESSION_COOKIE.length + 1) ?? ''
  return token.length <= 4096 && /^[A-Za-z0-9_.-]+$/.test(token) ? token : null
}

function isAdminIdentity(user: DecodedIdToken) {
  return (user.duoAdmin === true || user.duoAdminViewer === true) && user.email_verified === true &&
    ADMIN_PROVIDERS.has(user.firebase.sign_in_provider)
}

async function activeAdminRole(user: DecodedIdToken) {
  if (!isAdminIdentity(user)) return null
  const account = await getAuth().getUser(user.uid)
  if (account.disabled || !account.emailVerified ||
    !account.providerData.some(provider => provider.providerId === user.firebase.sign_in_provider)) return null
  if (account.customClaims?.duoAdmin === true && user.duoAdmin === true) return 'admin'
  if (account.customClaims?.duoAdminViewer === true) return 'viewer'
  return null
}

const requirePublishingAdmin: RequestHandler = (_req, res, next) => {
  if (res.locals.adminRole !== 'admin') return res.status(403).json({ error: 'admin_write_forbidden' })
  next()
}

async function wardrobeRecipient(value: unknown, accountUid: unknown) {
  const uid = accountUid === undefined ? null : documentId(accountUid)
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!uid && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new DuoDataError(400, 'Wybierz konto użytkownika.')
  }
  try {
    const auth = getAuth()
    return (uid ? await auth.getUser(uid) : await auth.getUserByEmail(email)).uid
  } catch (error) {
    if ((error as { code?: unknown })?.code === 'auth/user-not-found') {
      throw new DuoDataError(404, 'Nie znaleziono konta.')
    }
    throw error
  }
}

function wardrobeError(res: Response, error: unknown) {
  if (error instanceof DuoDataError) return res.status(error.status).json({ error: error.message })
  const code = (error as { code?: unknown })?.code
  if (code === 'auth/invalid-page-token') return res.status(400).json({ error: 'Nieprawidłowa strona listy kont.' })
  console.warn('[admin] Pet wardrobe request failed', code)
  return res.status(503).json({ error: 'Garderoba jest chwilowo niedostępna.' })
}

export function createAdminRouter(db: Firestore, getRtdb: () => Parameters<typeof reviewCommunityReport>[1] = () => null) {
  const admin = Router()

  admin.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    const origin = req.get('origin')
    const localOrigin = process.env.FUNCTIONS_EMULATOR === 'true' && process.env.GCLOUD_PROJECT === 'demo-duonest' &&
      /^(127\.0\.0\.1|localhost):9099$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '') &&
      /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}$/.test(origin ?? '')
    if (!localOrigin && ((origin && origin !== ADMIN_ORIGIN) || (req.method !== 'GET' && origin !== ADMIN_ORIGIN))) {
      return res.status(403).json({ error: 'admin_request_forbidden' })
    }
    return next()
  })

  admin.post('/session', async (req, res) => {
    const bearer = req.get('authorization')?.match(/^Bearer (\S+)$/i)
    if (!bearer) return res.status(401).json({ error: 'admin_login_required' })

    try {
      const auth = getAuth()
      const user = await auth.verifyIdToken(bearer[1], true)
      const authAge = Date.now() / 1000 - user.auth_time
      if (!Number.isFinite(authAge) || authAge < -60 || authAge > 300 || !await activeAdminRole(user)) {
        return res.status(403).json({ error: 'admin_login_denied' })
      }

      const cookie = await auth.createSessionCookie(bearer[1], { expiresIn: SESSION_DURATION })
      res.cookie(SESSION_COOKIE, cookie, { ...COOKIE_OPTIONS, maxAge: SESSION_DURATION })
      return res.json({ expiresAt: Date.now() + SESSION_DURATION })
    } catch {
      return res.status(403).json({ error: 'admin_login_denied' })
    }
  })

  // Clear the browser session even when its cookie is expired or the role was revoked.
  admin.delete('/session', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS)
    return res.status(204).end()
  })

  const requireSession: RequestHandler = async (req, res, next) => {
    const cookie = readSessionCookie(req)
    if (!cookie) return res.status(401).json({ error: 'admin_login_required' })
    try {
      const auth = getAuth()
      const user = await auth.verifySessionCookie(cookie, true)
      const role = await activeAdminRole(user)
      if (!role) {
        return res.status(403).json({ error: 'admin_login_denied' })
      }
      res.locals.adminUid = user.uid
      res.locals.adminRole = role
      res.locals.adminExpiresAt = user.exp * 1000
      return next()
    } catch (error) {
      const code = (error as { code?: string })?.code
      if (code && INVALID_SESSION_CODES.has(code)) return res.status(401).json({ error: 'admin_login_required' })
      return res.status(503).json({ error: 'admin_session_unavailable' })
    }
  }
  admin.use(requireSession)

  admin.get('/community-reports', requirePublishingAdmin, async (_req, res) => {
    try {
      return res.json(await listCommunityReports(db))
    } catch {
      return res.status(503).json({ error: 'Nie udało się odczytać zgłoszeń.' })
    }
  })

  admin.post('/community-reports/:id', requirePublishingAdmin, async (req, res) => {
    try {
      return res.json(await reviewCommunityReport(db, getRtdb(), getAuth(), res.locals.adminUid, req.params.id, req.body?.action))
    } catch (error) {
      return res.status(error instanceof DuoDataError ? error.status : 503)
        .json({ error: error instanceof DuoDataError ? error.message : 'Nie udało się zapisać decyzji.' })
    }
  })

  const food = Router()
  food.use(requirePublishingAdmin)
  food.get('/', async (_req, res, next) => {
    try {
      return res.json({ items: await listPetFood(db), species: listPetSpecies() })
    } catch (error) { return next(error) }
  })
  food.put('/:id', async (req, res, next) => {
    try { return res.json({ item: await savePetFood(db, req.params.id, req.body) }) } catch (error) { return next(error) }
  })
  food.delete('/:id', async (req, res, next) => {
    try {
      await deletePetFood(db, req.params.id)
      return res.status(204).end()
    } catch (error) { return next(error) }
  })
  food.use((error: unknown, _req: Request, res: Response, _next: unknown) => {
    if (error instanceof DuoDataError) return res.status(error.status).json({ error: error.message })
    console.warn('[admin] Pet food request failed', (error as { code?: unknown })?.code)
    return res.status(503).json({ error: 'Katalog jedzenia jest chwilowo niedostępny.' })
  })
  admin.use('/pet-food', food)

  admin.get('/pet-wardrobe', requirePublishingAdmin, async (req, res) => {
    try {
      const catalog = await listPetWardrobe(db)
      const result = req.query.rendering === 'catalog' ? catalog : legacyPetWardrobeCatalog(catalog)
      return res.json(req.query.assets === 'storage' ? result : await legacyPetWardrobeItems(result))
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.put('/pet-wardrobe/items/:id', requirePublishingAdmin, async (req, res) => {
    try {
      const result = await savePetWardrobeItem(db, req.params.id, req.body)
      const item = req.query.rendering === 'catalog' ? result.item : legacyPetWardrobeRendering(result.item)
      return res.json({ item: req.query.assets === 'storage' ? item : await legacyPetWardrobeItem(item) })
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.delete('/pet-wardrobe/items/:id', requirePublishingAdmin, async (req, res) => {
    try {
      await deletePetWardrobeItem(db, req.params.id)
      return res.status(204).end()
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.get('/pet-wardrobe/users', requirePublishingAdmin, async (req, res) => {
    try {
      return res.json(await listPetWardrobeAccounts(getAuth(), req.query))
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.get('/pet-wardrobe/pairs', requirePublishingAdmin, async (req, res) => {
    try {
      return res.json(await listPetWardrobePairs(db, getAuth(), req.query))
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.get('/pet-wardrobe/grants', requirePublishingAdmin, async (req, res) => {
    try {
      const target = req.query.pairId === undefined
        ? await wardrobeRecipient(req.query.email, req.query.uid) : { pairId: req.query.pairId }
      return res.json(await readPetWardrobeGrants(db, target))
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  admin.put('/pet-wardrobe/grants', requirePublishingAdmin, async (req, res) => {
    try {
      const target = req.body?.pairId === undefined
        ? await wardrobeRecipient(req.body?.email, req.body?.uid) : { pairId: req.body.pairId }
      return res.json(await changePetWardrobeGrant(db, target, req.body?.itemId, req.body?.action, req.body?.partnershipId))
    } catch (error) {
      return wardrobeError(res, error)
    }
  })

  const changeBulkWardrobeGrants = (requireFilters: boolean): RequestHandler => async (req, res) => {
    try {
      if (requireFilters && (typeof req.body?.filters?.q !== 'string' || typeof req.body?.filters?.status !== 'string')) {
        throw new DuoDataError(400, 'Zastosuj filtry Gniazdek przed wykonaniem operacji.')
      }
      return res.json(await changeAllPetWardrobeGrants(db, getAuth(), req.body))
    } catch (error) {
      return wardrobeError(res, error)
    }
  }
  admin.put('/pet-wardrobe/grants/all', requirePublishingAdmin, changeBulkWardrobeGrants(false))
  admin.put('/pet-wardrobe/grants/filtered', requirePublishingAdmin, changeBulkWardrobeGrants(true))

  admin.get('/dashboard', async (_req, res) => {
    try {
      return res.json({
        ...await readAdminDashboard(db), expiresAt: res.locals.adminExpiresAt,
        canPublish: res.locals.adminRole === 'admin'
      })
    } catch {
      return res.status(503).json({ error: 'admin_dashboard_unavailable' })
    }
  })

  admin.get('/analytics', async (req, res) => {
    const filters = parseAnalyticsFilters(req.query)
    if (!filters) return res.status(400).json({ error: 'invalid_analytics_filters' })
    if (!analyticsConfigured()) return res.json({ configured: false })
    try {
      return res.json({ configured: true, ...await readAnalytics(filters) })
    } catch (error) {
      console.warn('[admin] GA4 report unavailable', (error as { code?: unknown })?.code)
      return res.status(503).json({ error: 'admin_analytics_unavailable' })
    }
  })

  admin.get('/analytics-live', async (req, res) => {
    const { platform = 'all' } = req.query
    if (typeof platform !== 'string' || !['all', 'iOS', 'Android'].includes(platform)) {
      return res.status(400).json({ error: 'invalid_analytics_filters' })
    }
    if (!analyticsConfigured()) return res.json({ configured: false })
    try {
      return res.json({ configured: true, ...await readRealtimeAnalytics(platform) })
    } catch {
      return res.status(503).json({ error: 'admin_analytics_unavailable' })
    }
  })

  admin.get('/history', async (_req, res) => {
    try {
      return res.json(await readAdminHistory(db))
    } catch {
      return res.status(503).json({ error: 'admin_history_unavailable' })
    }
  })

  for (const platform of ['ios', 'android'] as const) {
    const route = `/${platform}-settings`
    admin.get(route, async (_req, res) => {
      try {
        return res.json(await readReleaseSettings(platform))
      } catch {
        return res.status(503).json({ error: 'admin_settings_unavailable' })
      }
    })

    admin.put(route, async (req, res) => {
      if (res.locals.adminRole !== 'admin') return res.status(403).json({ error: 'admin_write_forbidden' })
      const settings = validateReleaseSettings(platform, req.body)
      if (!settings) return res.status(400).json({ error: `invalid_${platform}_settings` })
      try {
        const updated = await publishReleaseSettings(platform, settings, { db, actor: res.locals.adminUid })
        if (!updated) return res.status(409).json({ error: `${platform}_settings_changed` })
        return res.json(updated)
      } catch (error) {
        if ((error as { httpErrorCode?: { status?: number } })?.httpErrorCode?.status === 409) {
          return res.status(409).json({ error: `${platform}_settings_changed` })
        }
        return res.status(503).json({ error: 'admin_settings_unavailable' })
      }
    })
  }

  return admin
}
