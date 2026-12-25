import { onRequest } from 'firebase-functions/v2/https'
import { defineSecret } from 'firebase-functions/params'
import { region } from 'firebase-functions/v1'
import { getApp, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getDatabaseWithUrl } from 'firebase-admin/database'
import { getFirestore } from 'firebase-admin/firestore'
import { getMessaging } from 'firebase-admin/messaging'
import { databaseUrlForProject } from './firebaseProject'
import express from 'express'
import cors from 'cors'
import { getCalendarFeed, updateCalendarSubscription } from './calendarCore'
import { manageCalendarSources, syncDueCalendarSources } from './calendarSources'
import { mutateDuoData } from './duoMutations'
import { sendDueTaskReminders } from './taskReminders'
import { documentId, DuoDataError } from './partnershipAccess'
import { processScrape } from './wishlistScraper'
import { syncAccount, pairWithCode, disconnectPartnership, finishPartnershipRevocation, resolveCallerProfile, mirrorMembership, pairingRetryAfter } from './duoAccount'
import { refreshPartnerProfile } from './partnerProfile'
import { readProfileAvatar, writeProfileAvatar } from './profileAvatar'
import { AVATAR_MIME_TYPES, MAX_AVATAR_BYTES, isAvatarMimeType } from './avatarFormats'
import { normalizeProfileAvatar } from './avatarImage'
import { handlePushAction, notifyDailyDoodleWidgets, notifySavedDoodle, notifyLocationWidgets, notifyMinigameInvite, notifyPetWidgets, PUSH_ACTIONS, type PushAction } from './pushCore'
import { isMinigameName } from './minigameInvite'
import { handleMusicAction, isMusicAction } from './musicCore'
import { handleMoviesTrending, handleMoviesSearch, handleMoviesRandom } from './moviesCore'
import { handleMealsCategories, handleMealsSearch, handleMealsLookup, handleMealsImport } from './mealsCore'
import { recipeImportFailure } from './recipeImportMessages'
import { requireDuoClient } from './clientAccess'
import { rateLimit } from './rateLimit'
import { readWidgetDoodle, readWidgetLocation, readWidgetPet, removeWidgetAccess, scheduleWidgetLocationRequests, updateWidgetAccess } from './widgetAccess'
import { MAX_PET_WIDGET_REQUEST_BYTES, publishPetWidgetPortrait } from './petWidget'
import { storeNativeDiagnosticReports } from './nativeDiagnostics'
import { createAdminRouter } from './adminAccess'
import { PET_WARDROBE_LIMITS, type PetWardrobeSnapshot } from './petWardrobe'
import { legacyPetWardrobeCatalog, legacyPetWardrobeItems } from './petWardrobeAssets'
import { isCurrentLocationSession, claimDuoLocation, locationSession, revokeDuoLocation, publishDuoLocation, requestDuoLocation } from './duoLocation'
import { manageLocationHistory, revokeHistoryDevice, uploadLocationHistory } from './locationHistory'
import { requestPasswordReset, sendVerificationEmail } from './authEmails'
import { LAST_FM_CALLBACK_PATH } from './lastFmHandoff'
import { forwardEmailAction, returnFromLastFm } from './webHandoffs'
import { manageAccountSessions } from './accountSessions'
import { beginAccountDeletion, completeAccountDeletion, getAccountDeletionStatus } from './accountDeletion'
import { manageCommunity } from './communityModeration'
import { checkCommunityText, requireCommunityTerms } from './communityTerms'
import { findAuthUser } from './authUser'

// Inicjalizacja Firebase Admin
if (getApps().length === 0) {
  initializeApp()
}

const db = getFirestore()
const auth = getAuth()
const limit = (scope: string, max: number, message: string) => rateLimit(db, scope, max, message)
const apiServiceAccount = process.env.DUO_API_SERVICE_ACCOUNT?.trim() || 'duonest-api@duonest-38dc2.iam.gserviceaccount.com'

// Realtime Database (null if the project has no default RTDB instance)
const getRtdb = () => {
  try {
    const app = getApp()
    const project = app.options.projectId || process.env.GCLOUD_PROJECT
    const url = process.env.FIREBASE_DATABASE_URL || app.options.databaseURL ||
      (process.env.FIREBASE_DATABASE_EMULATOR_HOST && project?.startsWith('demo-')
        ? `https://${project}-default-rtdb.firebaseio.com`
        : databaseUrlForProject(project))
    return url ? getDatabaseWithUrl(url, app) : null
  } catch (_) {
    return null
  }
}

const decodedUser = (req: any) => ({
  uid: req.user.uid,
  email: req.user.email,
  name: typeof req.user.name === 'string' ? req.user.name : undefined,
  email_verified: req.user.email_verified === true
})

export const provisionDuoProfile = region('europe-west1').runWith({ failurePolicy: true })
  .auth.user().onCreate(async (eventUser, context) => {
    if (Date.now() - Date.parse(context.timestamp) > 24 * 60 * 60_000) return
    const user = await findAuthUser(auth, eventUser.uid)
    if (!user) return
    if (user.disabled || (!user.email && !user.providerData.length)) return
    try {
      await syncAccount(db, getRtdb(), {
        uid: user.uid,
        email: user.email,
        name: user.displayName,
        email_verified: user.emailVerified
      })
    } catch (error) {
      if (!(error instanceof DuoDataError) || error.message !== 'account_deletion_pending') throw error
    }
  })

export const resumeAccountDeletion = region('europe-west1')
  .runWith({ serviceAccount: apiServiceAccount, failurePolicy: true, timeoutSeconds: 540 })
  .firestore.document('account_deletions/{requestId}').onCreate(async snapshot => {
    const uid = snapshot.get('uid')
    if (typeof uid === 'string') await completeAccountDeletion(db, getRtdb(), auth, uid)
  })

export const syncDuoMembership = region('europe-west1').runWith({ failurePolicy: true })
  .firestore.document('members/{uid}').onWrite(async (_, context) => {
    const rtdb = getRtdb()
    if (!rtdb) throw new Error('Realtime Database is unavailable')
    await mirrorMembership(db, rtdb, context.params.uid)
  })

export const completeDuoDisconnection = region('europe-west1').runWith({ failurePolicy: true })
  .database.ref('revoked_partnerships/{pid}').onCreate(async (snapshot, context) => {
    const uid = snapshot.child('requested_by').val()
    if (typeof uid !== 'string' || !uid) return
    const rtdb = getRtdb()
    if (!rtdb) throw new Error('Realtime Database is unavailable')
    await finishPartnershipRevocation(db, rtdb, uid, context.params.pid)
  })

export const clearShoppingCategoryMemory = region('europe-west1').runWith({ failurePolicy: true })
  .firestore.document('partnerships/{pid}').onDelete(async snapshot => {
    await db.recursiveDelete(snapshot.ref.collection('shopping_categories'))
  })

export const syncPartnerProfile = region('europe-west1').runWith({ failurePolicy: true })
  .firestore.document('profiles/{id}').onWrite(async (_, context) => {
    await refreshPartnerProfile(db, context.params.id)
  })

export const refreshSavedDoodleWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('partnership_doodles/{id}').onCreate(async (snapshot, context) => {
    if (Date.now() - Date.parse(context.timestamp) > 24 * 60 * 60_000) return
    const pid = snapshot.get('partnership_id')
    if (typeof pid === 'string' && pid && !pid.includes('/')) {
      await notifySavedDoodle(db, getMessaging(), pid, snapshot.id)
    }
  })

export const refreshDailyDoodleWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('daily_doodles/{id}').onWrite(async ({ before, after }, context) => {
    if (!after.exists || Date.now() - Date.parse(context.timestamp) > 24 * 60 * 60_000) return
    const pid = after.get('partnership_id')
    const authorId = after.get('author_id')
    const strokes = after.get('strokes')
    const sharedAt = after.get('shared_at')
    if (typeof pid !== 'string' || !pid || pid.includes('/') ||
        typeof authorId !== 'string' || !authorId || !Array.isArray(strokes)) return
    await notifyDailyDoodleWidgets(db, getMessaging(), pid, authorId, strokes.length > 0,
      typeof sharedAt === 'string' && sharedAt === after.get('updated_at') && sharedAt !== before.get('shared_at'))
  })

// Widgets refresh their last read on writes and early revocations.
export const refreshPartnerLocationWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('partnership_locations/{pid}/location_fixes/{profileId}').onWrite(async ({ before, after }, context) => {
    if (!isCurrentLocationSession((after.exists ? after : before).get('sessionVersion'))) return
    const now = Date.now()
    const occurred = Date.parse(context.timestamp)
    if (now - occurred > 5 * 60_000) return
    const deadline = (after.exists ? after : before).get('expires_at')?.toMillis?.()
    if (deadline !== undefined && deadline <= (after.exists ? now : occurred)) return
    await notifyLocationWidgets(db, getMessaging(), context.params.pid, context.params.profileId)
  })

export const refreshCalendarSources = region('europe-west1')
  .runWith({ serviceAccount: apiServiceAccount, timeoutSeconds: 240, memory: '512MB', maxInstances: 1 })
  .pubsub.schedule('every 10 minutes').timeZone('Etc/UTC').onRun(async () => {
    if (process.env.FUNCTIONS_EMULATOR !== 'true') await syncDueCalendarSources(db)
  })

export const pollPartnerLocationWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], timeoutSeconds: 120, maxInstances: 1 })
  .pubsub.schedule('every 1 minutes').timeZone('Etc/UTC').onRun(async () => {
    if (process.env.FUNCTIONS_EMULATOR !== 'true') await scheduleWidgetLocationRequests(db, auth, getMessaging())
  })

export const deliverTaskReminders = region('europe-west1')
  .runWith({ serviceAccount: apiServiceAccount, timeoutSeconds: 120, maxInstances: 1 })
  .pubsub.schedule('every 1 minutes').timeZone('Etc/UTC').onRun(async () => {
    if (process.env.FUNCTIONS_EMULATOR !== 'true') await sendDueTaskReminders(db, getMessaging())
  })

export const refreshPartnerLocationWidgetFailures = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('partnership_locations/{pid}/location_requests/{profileId}').onWrite(async ({ before, after }, context) => {
    if (!isCurrentLocationSession((after.exists ? after : before).get('sessionVersion'))) return
    if (Date.now() - Date.parse(context.timestamp) > 5 * 60_000) return
    const status = after.get('status')
    if (!after.exists && before.exists && before.get('status') !== 'completed' ||
        ['permission-denied', 'services-disabled', 'unavailable'].includes(status)) {
      await notifyLocationWidgets(db, getMessaging(), context.params.pid, context.params.profileId)
    }
  })

export const refreshPetWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('partnerships/{pid}').onUpdate(async ({ before, after }, context) => {
    if (Date.now() - Date.parse(context.timestamp) > 5 * 60_000) return
    const fields = ['pet_care.sleeping', 'pet_care.species', 'pet_wardrobe_revision', 'pet_name']
    if (fields.some(field => before.get(field) !== after.get(field))) {
      await notifyPetWidgets(db, getMessaging(), context.params.pid)
    }
  })

export const refreshPetPortraitWidgets = region('europe-west1')
  .runWith({ secrets: ['APNS_KEY_PRODUCTION', 'APNS_KEY_SANDBOX'], failurePolicy: true })
  .firestore.document('partnerships/{pid}/widget_pet_portraits/{pose}').onWrite(async ({ after }, context) => {
    if (!after.exists || Date.now() - Date.parse(context.timestamp) > 5 * 60_000) return
    await notifyPetWidgets(db, getMessaging(), context.params.pid, context.params.pose)
  })

export const pushMinigameInvite = region('europe-west1').runWith({ serviceAccount: apiServiceAccount })
  .firestore.document('partnerships/{pid}/minigame_invites/{game}').onWrite(async ({ before, after }, context) => {
    const { pid, game } = context.params
    if (!after.exists || !isMinigameName(game) || process.env.FUNCTIONS_EMULATOR === 'true') return
    const roomId = after.get('roomId')
    if (before.get('roomId') === roomId) return
    await notifyMinigameInvite(db, getMessaging(), pid, game, roomId)
  })

const app = express()
app.use(cors({ origin: true }))
app.get(['/auth/action', '/verified', '/reset-password'], forwardEmailAction)
app.get(LAST_FM_CALLBACK_PATH, returnFromLastFm)
app.post('/api/location/claim', express.json({ limit: '1kb' }), async (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (((req as { rawBody?: Buffer }).rawBody?.length ?? 0) > 1024) return res.sendStatus(413)
  try {
    res.json(await claimDuoLocation(db, auth, req.get('Authorization') || '', req.body || {}))
  } catch (error) {
    respondToDataError(res, error)
  }
})
// Native background updates authenticate with a one-use location credential.
app.post('/api/location/update', express.json({ limit: '3kb' }), async (req, res) => {
  if (((req as { rawBody?: Buffer }).rawBody?.length ?? 0) > 3 * 1024) {
    return res.status(413).json({ error: 'Dane żądania są za duże.' })
  }
  res.set('Cache-Control', 'no-store')
  try {
    res.json(await publishDuoLocation(db, auth, req.get('Authorization') || '', req.body || {}))
  } catch (error) {
    respondToDataError(res, error)
  }
})
// A stopped installation may reconnect after signing out. Its random grant can only revoke itself.
app.post('/api/location/revoke-device', express.json({ limit: '1kb' }), async (req, res) => {
  if (((req as { rawBody?: Buffer }).rawBody?.length ?? 0) > 1024) return res.sendStatus(413)
  const grant = /^Bearer ([a-f0-9]{32})$/.exec(req.get('Authorization') || '')?.[1]
  const uid = req.body?.uid
  if (!grant || typeof uid !== 'string' || !uid || uid.length > 128 || uid.includes('/')) return res.sendStatus(400)
  res.set('Cache-Control', 'no-store')
  try {
    await revokeDuoLocation(db, uid, grant)
    res.sendStatus(204)
  } catch (error) { respondToDataError(res, error) }
})
// An attested app exchanges its authenticated session for a scoped native recording lease.
const parseHistoryUpload = express.json({ limit: '384kb' })
app.post('/api/location/history/upload', limit('location_history_upload_ip', 240, 'location_history_upload_limit'), (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  parseHistoryUpload(req, res, error => {
    if (error) return res.sendStatus(error.status === 413 ? 413 : 400)
    next()
  })
}, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (((req as { rawBody?: Buffer }).rawBody?.length ?? 0) > 384 * 1024) return res.sendStatus(413)
  try {
    res.json(await uploadLocationHistory(db, auth, req.get('Authorization') || '', req.body))
  } catch (error) {
    if (error instanceof DuoDataError && error.status === 429) res.set('Retry-After', '3600')
    respondToDataError(res, error)
  }
})
app.post('/api/location/history/revoke', limit('location_history_revoke_ip', 120, 'location_history_upload_limit'), async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    await revokeHistoryDevice(db, req.get('Authorization') || '')
    res.sendStatus(204)
  } catch (error) {
    respondToDataError(res, error)
  }
})
app.use(requireDuoClient)
const maxJsonBytes = 100 * 1024
const parseJson = express.json({ limit: maxJsonBytes })
const parseWardrobeJson = express.json({ limit: PET_WARDROBE_LIMITS.maxRequestBytes })
const parsePetPortraitJson = express.json({ limit: MAX_PET_WIDGET_REQUEST_BYTES })
app.use((req, res, next) => {
  const wardrobeItem = req.method === 'PUT' && /^\/api\/admin\/pet-wardrobe\/items\/[a-z][a-z0-9_]{0,47}\/?$/.test(req.path)
  const petPortrait = req.method === 'POST' && req.path === '/api/widget/pet/portrait'
  const limit = petPortrait ? MAX_PET_WIDGET_REQUEST_BYTES : wardrobeItem ? PET_WARDROBE_LIMITS.maxRequestBytes : maxJsonBytes
  const rawBody = (req as { rawBody?: Buffer }).rawBody
  if (req.is('application/json') && rawBody && rawBody.length > limit) {
    return res.status(413).json({ error: 'Dane żądania są za duże.' })
  }
  return (petPortrait ? parsePetPortraitJson : wardrobeItem ? parseWardrobeJson : parseJson)(req, res, next)
})
app.use('/api/admin', createAdminRouter(db, getRtdb))

// Middleware uwierzytelniania tokenu Firebase
async function requireAuth(req: any, res: any, next: any) {
  const authHeader = req.headers.authorization || ''
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  if (!match) {
    return res.status(401).json({ error: 'Zaloguj się ponownie i spróbuj jeszcze raz.' })
  }
  try {
    const decoded = await auth.verifyIdToken(match[1], true)
    req.user = decoded
    next()
  } catch {
    return res.status(401).json({ error: 'Zaloguj się ponownie i spróbuj jeszcze raz.' })
  }
}

app.post('/api/auth/verification-email', requireAuth, async (req: any, res) => {
  await sendVerificationEmail(auth, db, req.user.uid, res)
})

app.post('/api/auth/password-reset', async (req, res) => {
  await requestPasswordReset(auth, db, req, res)
})

// -----------------------------------------------------------------------------
// 1. FILMY (TMDB)
// -----------------------------------------------------------------------------
app.get('/api/movies/trending', limit('movie_trending', 40, 'Zbyt wiele zapytań o trendy filmowe. Spróbuj ponownie za chwilę.'), async (req, res) => {
  try {
    const result = await handleMoviesTrending(req.query)
    res.json(result)
  } catch (err: any) {
    console.error('[movies/trending]', err)
    res.status(500).json({ success: false, error: 'Nie udało się wczytać filmów.', results: [] })
  }
})

app.get('/api/movies/search', limit('movie_search', 40, 'Zbyt wiele zapytań o filmy. Spróbuj ponownie za chwilę.'), async (req, res) => {
  try {
    const result = await handleMoviesSearch(req.query)
    res.json(result)
  } catch (err: any) {
    console.error('[movies/search]', err)
    res.status(500).json({ success: false, error: 'Nie udało się wyszukać filmów.', results: [] })
  }
})

app.get('/api/movies/random', limit('movie_random', 30, 'Zbyt wiele prób losowania. Spróbuj ponownie za chwilę.'), async (req, res) => {
  try {
    const result = await handleMoviesRandom(req.query)
    res.json(result)
  } catch (err: any) {
    console.error('[movies/random]', err)
    res.status(500).json({ success: false, error: 'Nie udało się wylosować filmu.' })
  }
})

// -----------------------------------------------------------------------------
// 2. PRZEPISY (MEALS)
// -----------------------------------------------------------------------------
app.get('/api/meals/categories', async (_req, res) => {
  try {
    const result = await handleMealsCategories()
    res.json(result)
  } catch (err: any) {
    console.error('[meals/categories]', err)
    res.status(500).json({ categories: [], areas: [], error: 'Nie udało się wczytać kategorii przepisów.' })
  }
})

app.get('/api/meals/search', limit('meals_search', 60, 'Zbyt wiele zapytań o przepisy. Spróbuj ponownie za chwilę.'), async (req, res) => {
  try {
    const result = await handleMealsSearch(req.query)
    res.json(result)
  } catch (err: any) {
    console.error('[meals/search]', err)
    res.status(500).json({ success: false, meals: [], error: 'Nie udało się wyszukać przepisów.' })
  }
})

app.get('/api/meals/lookup', limit('meals_lookup', 60, 'Zbyt wiele zapytań o przepis. Spróbuj ponownie za chwilę.'), async (req, res) => {
  try {
    const result = await handleMealsLookup(req.query)
    res.json(result)
  } catch (err: any) {
    console.error('[meals/lookup]', err)
    res.status(500).json({ success: false, meal: null, error: 'Nie udało się wczytać przepisu.' })
  }
})

app.post('/api/meals/import', requireAuth, limit('recipe_import', 20, 'Zbyt wiele prób importu przepisów. Odczekaj chwilę przed kolejną próbą.'), async (req: any, res) => {
  try {
    const result = await handleMealsImport(req.body)
    res.json(result)
  } catch (err: any) {
    console.error('[meals/import]', err)
    res.status(500).json(recipeImportFailure('failed'))
  }
})

// -----------------------------------------------------------------------------
// 3. KALENDARZ (iCal FEED)
// -----------------------------------------------------------------------------
function respondToDataError(res: express.Response, error: unknown) {
  if (error instanceof DuoDataError) {
    res.status(error.status).json({ error: error.message, userMessage: error.message })
    return
  }
  console.error('[duo-data]', (error as any)?.code)
  res.status(500).json({ error: 'Operacja chwilowo niedostępna.' })
}

app.get('/api/avatar/:id', requireAuth, async (req: any, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const image = await readProfileAvatar(db, req.user.uid, req.params.id)
    res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(image)
  } catch (error) {
    respondToDataError(res, error)
  }
})

const avatarLimit = limit('avatar', 10, 'avatar_rate_limited')
app.post('/api/avatar', requireAuth, avatarLimit, express.raw({ type: AVATAR_MIME_TYPES, limit: MAX_AVATAR_BYTES }), async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    await requireCommunityTerms(db, req.user.uid)
    const type = req.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
    if (!isAvatarMimeType(type)) throw new DuoDataError(415, 'Wybierz zdjęcie w obsługiwanym formacie.')
    const image = req.rawBody ?? req.body
    if (Number(req.get('Content-Length')) > MAX_AVATAR_BYTES || image?.length > MAX_AVATAR_BYTES) {
      throw new DuoDataError(413, 'Zdjęcie jest za duże.')
    }
    if (!Buffer.isBuffer(image) || !image.length) throw new DuoDataError(400, 'Nie wybrano zdjęcia.')
    res.json(await writeProfileAvatar(db, req.user.uid, await normalizeProfileAvatar(image, type)))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.delete('/api/avatar', requireAuth, avatarLimit, async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    res.json(await writeProfileAvatar(db, req.user.uid, null))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.get('/api/calendar/feed', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const feed = await getCalendarFeed(db, req.query.token)
    res.set('Content-Type', 'text/calendar; charset=utf-8')
    res.set('Content-Disposition', 'inline; filename="duonest-calendar.ics"')
    res.send(feed)
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/calendar/sources', requireAuth,
  limit('calendar-sources', 18, 'Zbyt wiele operacji na planach. Spróbuj ponownie za minutę.'),
  async (req: any, res) => {
    res.set('Cache-Control', 'private, no-store')
    try {
      if (['connect', 'change'].includes(req.body?.action)) await requireCommunityTerms(db, req.user.uid)
      res.json(await manageCalendarSources(db, req.user.uid, req.body ?? {}))
    } catch (error) {
      respondToDataError(res, error)
    }
  })

app.post('/api/calendar/subscription', requireAuth, async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    res.json(await updateCalendarSubscription(db, req.user.uid, req.body?.action))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/duo/mutate', requireAuth, async (req: any, res) => {
  try {
    if (['tasks/create', 'tasks/edit', 'savings/create', 'savings/update', 'savings/deposit', 'meals/save'].includes(req.body?.action)) {
      await requireCommunityTerms(db, req.user.uid)
      checkCommunityText(req.body)
    }
    const result = await mutateDuoData(db, req.user.uid, req.body)
    if (req.body?.action === 'pet/wardrobe') {
      const snapshot = result as PetWardrobeSnapshot
      const wardrobe = req.body.rendering === 'catalog' ? snapshot : legacyPetWardrobeCatalog(snapshot)
      return res.json(req.body.assets === 'storage' ? wardrobe : await legacyPetWardrobeItems(wardrobe))
    }
    return res.json(result)
  } catch (error) {
    respondToDataError(res, error)
  }
})

// -----------------------------------------------------------------------------
// 4. POWIADOMIENIA PUSH – Web Push (PWA) + FCM (aplikacja iOS), see pushCore.ts
// -----------------------------------------------------------------------------
const PUSH_LIMITS: Record<PushAction, number> = { subscribe: 20, unsubscribe: 20, send: 30, test: 6 }

app.post('/api/diagnostics/:platform', requireAuth, limit('diagnostics', 5, 'too_many_diagnostics_batches'), async (req: any, res) => {
  const { platform } = req.params
  if (platform !== 'ios' && platform !== 'android') return res.sendStatus(404)
  if (res.locals.duoPlatform && res.locals.duoPlatform !== platform) return res.sendStatus(403)
  const reports = req.body?.reports
  if (!Array.isArray(reports) || reports.length === 0 || reports.length > 8) {
    return res.status(400).json({ error: 'invalid_diagnostics_batch' })
  }
  try {
    await storeNativeDiagnosticReports(db, platform, reports)
    return res.json({ success: true })
  } catch {
    return res.status(503).json({ error: 'diagnostics_unavailable' })
  }
})

for (const action of PUSH_ACTIONS) {
  app.post(`/api/push/${action}`, requireAuth, limit('push_' + action, PUSH_LIMITS[action], 'Zbyt wiele żądań. Odczekaj chwilę.'), async (req: any, res: any) => {
    try {
      const profile = await resolveCallerProfile(db, decodedUser(req))
      if (!profile) return res.status(403).json({ success: false, error: 'No profile is linked to this account' })
      const result = await handlePushAction(db, getMessaging(), {
        uid: req.user.uid,
        profileId: profile.id,
        partnershipId: profile.partnership_id || null
      }, action, req.body || {})
      res.status(result.status).json(result.body)
    } catch (err: any) {
      console.error(`[push/${action}]`, err)
      res.status(500).json({ success: false, error: 'Nie udało się wysłać powiadomienia.' })
    }
  })
}

app.post('/api/wishlist/preview', requireAuth, limit('scrape', 15, 'Zbyt wiele zapytań podglądu linku. Odczekaj chwilę.'), async (req: any, res) => {
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : ''
  if (url.length > 2048) return res.status(400).json({ success: false, error: 'Link jest zbyt długi.' })
  try {
    res.json(await processScrape(url))
  } catch (error) {
    respondToDataError(res, error)
  }
})

// -----------------------------------------------------------------------------
// 4b. KONTO, CZŁONKOSTWO I PAROWANIE (wymaga uprawnień administratora)
// -----------------------------------------------------------------------------
app.post('/api/widget/session', requireAuth, updateWidgetAccess(db))
app.delete('/api/widget/session', removeWidgetAccess(db, 'session'))
app.get('/api/widget/doodle', readWidgetDoodle(db, auth))
app.get('/api/widget/location', readWidgetLocation(db, auth, process.env.FUNCTIONS_EMULATOR === 'true' ? undefined : getMessaging()))
app.post('/api/widget/location/subscription', removeWidgetAccess(db, 'location'))
app.get('/api/widget/pet', readWidgetPet(db, auth))
app.post('/api/widget/pet/portrait', requireAuth, publishPetWidgetPortrait(db))

// Older apps need this response to select the native map and current-location API.
app.post('/api/location/sharing', requireAuth, limit('location_mode', 120, 'location_mode_rate'), (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (req.body?.action !== 'status' || Object.keys(req.body).length !== 1) return res.sendStatus(404)
  res.json({ available: false, e2eeOnly: false, incoming: null, outgoing: null })
})

app.post('/api/location/session', requireAuth, async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const bodyPlatform = req.body?.platform
    const platform = res.locals.duoPlatform ?? (process.env.DUO_APP_CHECK_ENFORCE !== 'true' &&
      (bodyPlatform === 'ios' || bodyPlatform === 'android') ? bodyPlatform : undefined)
    if (process.env.DUO_APP_CHECK_ENFORCE === 'true' && !platform && req.body?.action !== 'stop') {
      return res.status(403).json({ error: 'native_app_required' })
    }
    const client = platform ? { platform, version: req.get('X-DuoNest-Version') ?? '', build: req.get('X-DuoNest-Build') ?? '' } : undefined
    res.json(await locationSession(db, req.user.uid, req.user.auth_time * 1000, req.body?.action, req.body?.partnershipId, client, req.body?.pushToken, {
      grantId: req.body?.grantId, deviceBound: req.body?.deviceBound, sessionVersion: req.body?.sessionVersion, locationPushToken: req.body?.locationPushToken,
      retryInitialFix: req.body?.retryInitialFix, sharingMode: req.body?.sharingMode, deviceSecret: req.body?.deviceSecret
    }))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/location/request', requireAuth, async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const source = req.body?.source === 'map' ? 'map' : 'manual'
    res.json(await requestDuoLocation(db, getMessaging(), req.user.uid, req.body?.partnershipId, source))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/location/history', requireAuth, limit('location_history', 180, 'Odczekaj przed kolejnym odczytem historii.'), async (req: any, res) => {
  res.set('Cache-Control', 'private, no-store')
  const platform = res.locals.duoPlatform
  const client = platform === 'ios' || platform === 'android'
    ? { platform, version: req.get('X-DuoNest-Version') ?? '', build: req.get('X-DuoNest-Build') ?? '' }
    : undefined
  try {
    res.json(await manageLocationHistory(db, auth, req.user.uid, req.user.auth_time * 1000, req.body ?? {}, client))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/community', requireAuth, limit('community', 25, 'Odczekaj chwilę przed kolejną operacją.'), async (req: any, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    return res.json(await manageCommunity(db, getRtdb(), req.user.uid, req.body ?? {}))
  } catch (error) {
    return respondToDataError(res, error)
  }
})

app.post('/api/account/sync', requireAuth, async (req: any, res) => {
  try {
    res.json(await syncAccount(db, getRtdb(), decodedUser(req)))
  } catch (err: any) {
    respondToDataError(res, err)
  }
})

app.post('/api/account/sessions', requireAuth, limit('account_sessions', 90, 'Odczekaj przed kolejną operacją na sesjach.'), async (req: any, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    res.json(await manageAccountSessions(db, req.user, req.body ?? {}))
  } catch (error) {
    respondToDataError(res, error)
  }
})

app.post('/api/account/delete', requireAuth, async (req: any, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const result = await beginAccountDeletion(db, req.user.uid, req.user.auth_time)
    return res.status(result.deleted ? 200 : 202).json(result)
  } catch (error) {
    return respondToDataError(res, error)
  }
})

app.post('/api/account/deletion-status', limit('account_deletion_status', 60, 'Odczekaj chwilę przed kolejnym sprawdzeniem.'), async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    const status = await getAccountDeletionStatus(db, req.body?.receipt)
    if (!status) return res.sendStatus(404)
    return res.json(status)
  } catch (error) {
    return respondToDataError(res, error)
  }
})

app.post('/api/pairing/pair', requireAuth, async (req: any, res) => {
  try {
    // Only password accounts must confirm the address (Apple may hide the e-mail)
    if (req.user.firebase?.sign_in_provider === 'password' && req.user.email_verified !== true) {
      return res.status(403).json({ error: 'email_not_verified' })
    }
    await requireCommunityTerms(db, req.user.uid)
    const retryAfter = await pairingRetryAfter(db, req.user.uid)
    if (retryAfter) {
      res.set('Retry-After', String(retryAfter))
      res.set('Access-Control-Expose-Headers', 'Retry-After')
      return res.status(429).json({ error: 'pairing_rate_limited' })
    }
    const { pairing_input, display_name } = req.body || {}
    res.json(await pairWithCode(db, getRtdb(), decodedUser(req), String(pairing_input || ''), typeof display_name === 'string' ? display_name : null))
  } catch (err: any) {
    respondToDataError(res, err)
  }
})

app.post('/api/pairing/disconnect', requireAuth, async (req: any, res) => {
  try {
    const expected = req.body?.partnershipId === undefined ? undefined : documentId(req.body.partnershipId)
    res.json(await disconnectPartnership(db, getRtdb(), decodedUser(req), expected))
  } catch (err) {
    respondToDataError(res, err)
  }
})

// -----------------------------------------------------------------------------
// MUZYKA (Last.fm) – /api/lastfm/*, /api/music/*, /api/spotify/* (legacy alias)
// -----------------------------------------------------------------------------
app.all('/api/:group(lastfm|music|spotify)/:action', async (req: any, res: any, next: any) => {
  const { group, action } = req.params
  if (!isMusicAction(group, action)) return res.status(404).json({ success: false, error: 'Music endpoint not found' })
  return requireAuth(req, res, next)
}, async (req: any, res: any) => {
  try {
    res.set('Cache-Control', 'no-store')
    const profile = await resolveCallerProfile(db, decodedUser(req))
    if (!profile) return res.status(403).json({ success: false, error: 'No profile linked to account' })
    const result = await handleMusicAction(
      db,
      { id: profile.id, partnership_id: profile.partnership_id || null },
      req.params.group,
      req.params.action,
      req.method,
      req.body,
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    )
    res.status(result.status).json(result.body)
  } catch (err: any) {
    console.error('[music]', err)
    res.status(500).json({ success: false, error: 'Nie udało się połączyć z usługą muzyczną.' })
  }
})

// Eksport Cloud Function v2
export const api = onRequest(
  {
    region: 'europe-west1',
    memory: '512MiB',
    cors: true,
    invoker: 'public',
    serviceAccount: apiServiceAccount,
    secrets: [
      defineSecret('APNS_KEY_PRODUCTION'), defineSecret('APNS_KEY_SANDBOX'), defineSecret('RESEND_API_KEY'),
      defineSecret('LASTFM_API_KEY'), defineSecret('LASTFM_SHARED_SECRET'), defineSecret('TMDB_API_KEY')
    ]
  },
  app
)
