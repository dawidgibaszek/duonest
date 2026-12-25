/**
 * Music activity (Last.fm) backed by Firestore.
 *
 * Firestore (server-only collections, Admin SDK):
 *   music_connections/{profileId}  { service_username, session_key?, music_service, updated_at }
 *   music_presence/{profileId}     { partnership_id, is_visible, track, is_playing, progress_ms, duration_ms, fetched_at, updated_at }
 *
 * Env: LASTFM_API_KEY, LASTFM_SHARED_SECRET (the latter only for the OAuth flow).
 */
import { createHash } from 'crypto'
import { FieldValue } from 'firebase-admin/firestore'
import { findPartnerProfileId } from './partnershipAccess'

type Db = any

export interface MusicCaller {
  id: string
  partnership_id: string | null
}

export interface MusicResult {
  status: number
  body: any
}

const VALID_SERVICES = ['spotify', 'apple_music', 'youtube_music', 'tidal', 'lastfm']
const OBSERVATION_WINDOW_MS = 20_000
const DURATION_RETRY_MS = 60_000
const SITE_ORIGIN = 'https://duonestapp.pl'

const ok = (body: any): MusicResult => ({ status: 200, body })
const fail = (status: number, error: string, extra: Record<string, any> = {}): MusicResult => ({
  status,
  body: { success: false, error, ...extra }
})

// -----------------------------------------------------------------------------
// Last.fm API
// -----------------------------------------------------------------------------
function lastFmConfig() {
  const apiKey = process.env.LASTFM_API_KEY?.trim()
  const sharedSecret = process.env.LASTFM_SHARED_SECRET?.trim()
  if (!apiKey || apiKey === 'local') return null
  return { apiKey, sharedSecret: sharedSecret === 'local' ? undefined : sharedSecret }
}

const NOT_CONFIGURED = 'Integracja Last.fm nie jest skonfigurowana na serwerze'

function lastFmUrl(params: Record<string, string>) {
  const url = new URL('https://ws.audioscrobbler.com/2.0/')
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set('format', 'json')
  return url.toString()
}

function createApiSig(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params).sort().map((k) => `${k}${params[k]}`).join('') + secret
  return createHash('md5').update(base, 'utf8').digest('hex')
}

async function exchangeLastFmToken(token: string) {
  const config = lastFmConfig()
  if (!config || !config.sharedSecret) throw new Error(NOT_CONFIGURED)

  const params = { method: 'auth.getSession', api_key: config.apiKey, token }
  const res = await fetch(lastFmUrl({ ...params, api_sig: createApiSig(params, config.sharedSecret) }), {
    signal: AbortSignal.timeout(7000)
  })
  if (!res.ok) throw new Error(`Błąd autoryzacji Last.fm (${res.status})`)
  const data: any = await res.json()
  if (data?.error || !data?.session?.name || !data.session.key) throw new Error('Nie udało się pobrać sesji Last.fm')
  return { username: String(data.session.name), sessionKey: String(data.session.key) }
}

const trackLabel = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : ''

async function getTrackDuration(artist: string, trackName: string, album: string | null, apiKey: string): Promise<number | null> {
  try {
    const res = await fetch(lastFmUrl({ method: 'track.getinfo', artist, track: trackName, api_key: apiKey }))
    if (res.ok) {
      const track = ((await res.json()) as any)?.track
      const dur = Number(track?.duration)
      if (Number.isFinite(dur) && dur > 0 && (!album || !track?.album?.title || trackLabel(track.album.title) === trackLabel(album))) return dur
    }
  } catch {}
  if (album) {
    try {
      const res = await fetch(lastFmUrl({ method: 'album.getinfo', artist, album, api_key: apiKey }))
      if (res.ok) {
        const release = ((await res.json()) as any)?.album
        if (trackLabel(release?.name) === trackLabel(album) && trackLabel(release?.artist) === trackLabel(artist)) {
          const listed = release?.tracks?.track
          const tracks = Array.isArray(listed) ? listed : [listed]
          const match = tracks.find(item => trackLabel(item?.name) === trackLabel(trackName) &&
            (!item?.artist?.name || trackLabel(item.artist.name) === trackLabel(artist)))
          const seconds = Number(match?.duration)
          if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
        }
      }
    } catch {}
  }
  try {
    const term = [artist, trackName, album].filter(Boolean).join(' ')
    const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=8`)
    if (res.ok) {
      const results = ((await res.json()) as any)?.results
      const match = Array.isArray(results) && results.find(item =>
        trackLabel(item?.artistName) === trackLabel(artist) && trackLabel(item?.trackName) === trackLabel(trackName) &&
        (!album || trackLabel(item?.collectionName) === trackLabel(album)))
      const dur = Number(match?.trackTimeMillis)
      if (Number.isFinite(dur) && dur > 0) return dur
    }
  } catch {}
  return null
}

interface LivePlayback {
  isPlaying: boolean
  reportedStartMs: number | null
  track: {
    name: string
    artists: string[]
    album: string | null
    albumImageUrl: string | null
    externalUrl: string | null
  }
  fetchedAt: string
}

async function getLastFmUserPlayback(username: string): Promise<LivePlayback | null> {
  const config = lastFmConfig()
  if (!config) return null
  try {
    const res = await fetch(lastFmUrl({ method: 'user.getrecenttracks', user: username.trim(), api_key: config.apiKey, limit: '1' }))
    if (!res.ok) return null
    const raw = ((await res.json()) as any)?.recenttracks?.track
    if (!raw) return null
    const item = Array.isArray(raw) ? raw[0] : raw
    if (!item?.name) return null

    const isPlaying = item['@attr']?.nowplaying === 'true'
    const name = String(item.name || '').trim()
    const artist = String(item.artist?.['#text'] || item.artist?.name || '').trim()
    const album = String(item.album?.['#text'] || item.album?.name || '').trim() || null

    const uts = Number(item.date?.uts)

    const images = item.image || []
    const albumImageUrl =
      images.find((img: any) => img.size === 'extralarge')?.['#text'] ||
      images.find((img: any) => img.size === 'large')?.['#text'] ||
      images[images.length - 1]?.['#text'] ||
      null

    return {
      isPlaying,
      reportedStartMs: isPlaying && Number.isFinite(uts) && uts > 0 ? uts * 1000 : null,
      track: {
        name,
        artists: artist ? [artist] : [],
        album,
        albumImageUrl: albumImageUrl && String(albumImageUrl).startsWith('http') ? albumImageUrl : null,
        externalUrl: item.url || `https://open.spotify.com/search/${encodeURIComponent(`${name} ${artist}`)}`
      },
      fetchedAt: new Date().toISOString()
    }
  } catch (err) {
    console.error(`[Last.fm] Błąd pobierania utworów dla ${username}:`, err)
    return null
  }
}

function serviceSearchUrl(service: string, trackName: string, artistName: string, fallbackUrl: string | null) {
  const q = encodeURIComponent(`${trackName} ${artistName}`)
  switch (service) {
    case 'apple_music': return `https://music.apple.com/search?term=${q}`
    case 'youtube_music': return `https://music.youtube.com/search?q=${q}`
    case 'tidal': return `https://listen.tidal.com/search?q=${q}`
    case 'lastfm': return fallbackUrl || `https://www.last.fm/search?q=${q}`
    default: return `https://open.spotify.com/search/${q}`
  }
}

function frontendPlayback(playback: any, service = 'spotify') {
  if (!playback) return null
  return {
    is_playing: Boolean(playback.isPlaying),
    track_name: playback.track?.name || '',
    artist_name: Array.isArray(playback.track?.artists) ? playback.track.artists.join(', ') : (playback.track?.artists || ''),
    album_name: playback.track?.album || null,
    album_image_url: playback.track?.albumImageUrl || null,
    track_url: playback.track?.externalUrl || null,
    progress_ms: playback.progressMs ?? null,
    progress_estimated: typeof playback.progressMs === 'number',
    detected_elapsed_ms: playback.detectedElapsedMs ?? null,
    duration_ms: playback.durationMs ?? null,
    started_at: playback.track?.started_at || null,
    updated_at: playback.fetchedAt || new Date().toISOString(),
    music_service: playback.music_service || playback.track?.music_service || service || 'spotify'
  }
}

// -----------------------------------------------------------------------------
// Firestore helpers
// -----------------------------------------------------------------------------
const connRef = (db: Db, profileId: string) => db.collection('music_connections').doc(profileId)
const presenceRef = (db: Db, profileId: string) => db.collection('music_presence').doc(profileId)
const nowIso = () => new Date().toISOString()

async function saveConnection(db: Db, me: MusicCaller, username: string, sessionKey?: string) {
  const prev = (await connRef(db, me.id).get()).data()
  await connRef(db, me.id).set({
    service_username: username,
    session_key: sessionKey || FieldValue.delete(),
    music_service: prev?.music_service || 'spotify',
    updated_at: nowIso()
  }, { merge: true })
  await presenceRef(db, me.id).set({
    partnership_id: me.partnership_id || null,
    is_visible: true,
    updated_at: nowIso()
  }, { merge: true })
}

async function fetchUserMusic(db: Db, profileId: string, partnershipId: string | null) {
  const [connSnap, presenceSnap] = await Promise.all([connRef(db, profileId).get(), presenceRef(db, profileId).get()])
  const connection = connSnap.data()
  const presence: any = presenceSnap.data() || null

  const username = String(connection?.service_username || '').trim() || null
  const isVisible = presence ? presence.is_visible !== false : true
  const musicService = connection?.music_service || presence?.track?.music_service || 'spotify'

  if (!username) {
    return { connected: false, username: null, service: musicService, visible: isVisible, playback: null }
  }

  const live = await getLastFmUserPlayback(username)
  // Ignore estimates saved by the old algorithm or by a previous Last.fm account.
  const previous = presence?.lastfm_username === username ? presence : null
  if (live) {
    const sameTrack = previous?.track?.name === live.track.name &&
      previous.track.artists?.[0] === live.track.artists[0] && previous.track.album === live.track.album
    const observedAt = Date.parse(live.fetchedAt)
    let durationMs = sameTrack ? previous.duration_ms ?? null : null
    let durationCheckedAt = sameTrack ? previous.duration_checked_at ?? null : null
    const apiKey = lastFmConfig()?.apiKey
    const checkDuration = apiKey && durationMs === null &&
      (durationCheckedAt === null || observedAt - durationCheckedAt >= DURATION_RETRY_MS)
    if (checkDuration) {
      durationMs = await getTrackDuration(live.track.artists[0] || '', live.track.name, live.track.album, apiKey)
      durationCheckedAt = observedAt
    }
    const lastObservedAt = Date.parse(previous?.fetched_at || '')
    const gapMs = observedAt - lastObservedAt
    const recent = gapMs >= 0 && gapMs <= OBSERVATION_WINDOW_MS
    const continuing = sameTrack && previous?.is_playing && recent
    const detectedAt = live.isPlaying ? (continuing ? previous.track.detected_at ?? observedAt : observedAt) : null
    let startedAt: number | null = null

    if (live.isPlaying) {
      const reported = live.reportedStartMs
      if (reported !== null && reported <= observedAt && (durationMs === null || observedAt - reported < durationMs)) {
        startedAt = reported
      } else if (continuing) {
        startedAt = previous.track.started_at ?? null
      } else if (recent && !sameTrack) {
        // Last.fm can reveal a new track between two recent observations, not its playhead.
        startedAt = lastObservedAt + Math.floor(gapMs / 2)
      }
      if (startedAt !== null && startedAt > observedAt) startedAt = null
    }

    const track = {
      ...live.track,
      started_at: startedAt,
      detected_at: detectedAt,
      music_service: musicService,
      externalUrl: serviceSearchUrl(musicService, live.track.name, live.track.artists[0] || '', live.track.externalUrl)
    }

    const changed = !sameTrack || live.isPlaying !== previous?.is_playing ||
      startedAt !== previous?.track?.started_at || detectedAt !== previous?.track?.detected_at
    if (changed || checkDuration || gapMs >= 10_000) {
      const ref = presenceRef(db, profileId)
      await db.runTransaction(async (tx: any) => {
        const latest = (await tx.get(ref)).data()
        const latestObservedAt = Date.parse(latest?.fetched_at || '')
        if (latestObservedAt > observedAt || (latestObservedAt === observedAt && latest?.lastfm_username === username)) return
        tx.set(ref, {
          partnership_id: partnershipId,
          lastfm_username: username,
          track,
          is_playing: live.isPlaying,
          progress_ms: startedAt === null ? null : Math.min(observedAt - startedAt, durationMs ?? Infinity),
          duration_ms: durationMs,
          duration_checked_at: durationCheckedAt,
          fetched_at: live.fetchedAt,
          updated_at: live.fetchedAt
        }, { merge: true })
      }).catch((err: any) => console.warn('[music] presence write failed:', err?.message))
    }

    const now = Date.now()
    const elapsed = startedAt === null ? null : now - startedAt
    const progressMs = elapsed !== null && elapsed >= 0 ? Math.min(elapsed, durationMs ?? Infinity) : null
    return {
      connected: true,
      username,
      service: musicService,
      visible: isVisible,
      playback: {
        ...live,
        progressMs,
        progressEstimated: progressMs !== null,
        detectedElapsedMs: detectedAt === null ? null : Math.max(0, now - detectedAt),
        durationMs,
        track,
        music_service: musicService
      }
    }
  }

  // Last.fm unreachable – fall back to the cached presence
  const cachedPlayback = previous?.track
    ? {
        track: { ...previous.track, music_service: musicService },
        isPlaying: Boolean(previous.is_playing) && Date.now() - Date.parse(previous.fetched_at) <= OBSERVATION_WINDOW_MS,
        progressMs: null,
        durationMs: previous.duration_ms ?? null,
        fetchedAt: previous.fetched_at || nowIso(),
        music_service: musicService
      }
    : null

  return { connected: true, username, service: musicService, visible: isVisible, playback: cachedPlayback }
}

// -----------------------------------------------------------------------------
// Actions
// -----------------------------------------------------------------------------
async function status(db: Db, me: MusicCaller): Promise<MusicResult> {
  const partnerId = await findPartnerProfileId(db, me.id, me.partnership_id)
  const [mine, partner] = await Promise.all([
    fetchUserMusic(db, me.id, me.partnership_id),
    partnerId ? fetchUserMusic(db, partnerId, me.partnership_id) : Promise.resolve(null)
  ])
  const partnerPlayback = partner && partner.visible !== false ? partner.playback : null

  return ok({
    success: true,
    connected: mine.connected,
    visible: mine.visible,
    playback: mine.playback,
    partnerPlayback,
    connection: {
      connected: mine.connected,
      display_name: mine.username,
      visible_to_partner: mine.visible,
      music_service: mine.service || 'spotify',
      service: mine.service || 'spotify'
    },
    my_playback: frontendPlayback(mine.playback, mine.service),
    partner_playback: frontendPlayback(partnerPlayback, partner?.service)
  })
}

/** Builds the Last.fm login URL; the callback lands on the web app (Last.fm only allows http(s) callbacks). */
function start(origin: string | undefined): MusicResult {
  const config = lastFmConfig()
  if (!config?.sharedSecret) return fail(503, NOT_CONFIGURED)
  const base = origin && /^https?:\/\//i.test(origin) ? origin : SITE_ORIGIN
  const authUrl = new URL('https://www.last.fm/api/auth/')
  authUrl.searchParams.set('api_key', config.apiKey)
  authUrl.searchParams.set('cb', new URL('/auth/lastfm/callback', base).toString())
  return ok({ authorization_url: authUrl.toString() })
}

async function connect(db: Db, me: MusicCaller, body: any): Promise<MusicResult> {
  const config = lastFmConfig()
  if (!config) return fail(503, NOT_CONFIGURED)

  const username = typeof body?.username === 'string' ? body.username.trim() : ''
  if (!username || username.length > 64) return fail(400, 'Podaj poprawny login Last.fm')

  const unavailable = () => fail(503, 'Nie udało się sprawdzić loginu Last.fm. Spróbuj ponownie.')
  let confirmed: string
  try {
    const res = await fetch(lastFmUrl({ method: 'user.getinfo', user: username, api_key: config.apiKey }), {
      signal: AbortSignal.timeout(7000)
    })
    const data = await res.json().catch(() => null)
    if (res.status === 404 || data?.error === 6) return fail(404, 'Nie znaleziono takiego konta Last.fm.')
    if (!res.ok || data?.error || typeof data?.user?.name !== 'string') return unavailable()
    confirmed = data.user.name.trim()
    if (confirmed.toLowerCase() !== username.toLowerCase()) return unavailable()
  } catch {
    return unavailable()
  }

  await saveConnection(db, me, confirmed)
  const { playback } = await fetchUserMusic(db, me.id, me.partnership_id)
  return ok({ success: true, username: confirmed, playback })
}

async function callback(db: Db, me: MusicCaller, body: any): Promise<MusicResult> {
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  if (!token || token.length > 256) return fail(400, 'Nieprawidłowy token autoryzacji')
  try {
    const session = await exchangeLastFmToken(token)
    await saveConnection(db, me, session.username, session.sessionKey)
    return ok({ success: true, username: session.username })
  } catch (err: any) {
    console.error('[lastfm callback] token exchange failed:', err)
    return fail(500, err?.message || 'Nie udało się zweryfikować tokenu z Last.fm')
  }
}

async function disconnect(db: Db, me: MusicCaller): Promise<MusicResult> {
  await Promise.allSettled([
    connRef(db, me.id).delete(),
    presenceRef(db, me.id).set({
      track: null,
      is_playing: false,
      progress_ms: 0,
      duration_ms: 0,
      updated_at: nowIso()
    }, { merge: true })
  ])
  return ok({ success: true, connected: false })
}

async function visibility(db: Db, me: MusicCaller, body: any): Promise<MusicResult> {
  const visible = body?.visible_to_partner ?? body?.visible
  if (typeof visible !== 'boolean') return fail(400, 'Pole visible_to_partner musi być boolean')
  await presenceRef(db, me.id).set({
    partnership_id: me.partnership_id || null,
    is_visible: visible,
    updated_at: nowIso()
  }, { merge: true })
  return ok({ success: true, visible_to_partner: visible })
}

async function setService(db: Db, me: MusicCaller, body: any): Promise<MusicResult> {
  const raw = String(body?.service || body?.music_service || '').toLowerCase().trim()
  const service = VALID_SERVICES.includes(raw) ? raw : 'spotify'

  const conn = await connRef(db, me.id).get()
  if (conn.exists) await connRef(db, me.id).set({ music_service: service, updated_at: nowIso() }, { merge: true })

  const presence = (await presenceRef(db, me.id).get()).data()
  if (presence?.track) {
    await presenceRef(db, me.id).set({ track: { ...presence.track, music_service: service }, updated_at: nowIso() }, { merge: true })
  }
  return ok({ success: true, service })
}

const GET_ACTIONS = new Set(['status', 'playback', 'current-playback', 'start'])
const POST_ACTIONS = new Set(['connect', 'callback', 'disconnect', 'visibility', 'service'])

/** Is this a known action? Lets the caller answer 404 before authenticating. */
export function isMusicAction(group: string, action: string) {
  if (group === 'spotify') return ['status', 'playback', 'current-playback', 'disconnect', 'visibility'].includes(action)
  return GET_ACTIONS.has(action) || POST_ACTIONS.has(action)
}

/**
 * Dispatches /api/{lastfm|music|spotify}/{action}. `spotify/*` is the legacy
 * alias – the app only uses it for disconnect / visibility, which are shared.
 */
export async function handleMusicAction(
  db: Db,
  me: MusicCaller,
  group: string,
  action: string,
  method: string,
  body: any,
  origin?: string
): Promise<MusicResult> {
  if (!isMusicAction(group, action)) return fail(404, 'Music endpoint not found')
  const m = method.toUpperCase()
  if (GET_ACTIONS.has(action) && m !== 'GET') return fail(405, 'Method not allowed')
  if (POST_ACTIONS.has(action) && m !== 'POST') return fail(405, 'Method not allowed')

  switch (action) {
    case 'status':
    case 'playback':
    case 'current-playback':
      return status(db, me)
    case 'start':
      return start(origin)
    case 'connect':
      return connect(db, me, body)
    case 'callback':
      return callback(db, me, body)
    case 'disconnect':
      return disconnect(db, me)
    case 'visibility':
      return visibility(db, me, body)
    case 'service':
      return setService(db, me, body)
  }
  return fail(404, 'Music endpoint not found')
}
