import { createHash, randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { checkCommunityText } from './communityTerms'
import { DuoDataError, requirePartnership, type PartnershipAccess } from './partnershipAccess'
import { downloadCalendar, normalizeCalendarUrl } from './calendarDownload'
import { parseCalendarFeed, type CalendarOccurrence } from './calendarIcs'

const HOUR = 3600_000
const RETRY = 15 * 60_000
const SOURCES = 'calendar_sources'
type Visibility = 'private' | 'busy' | 'details'
type Source = {
  id: string; url: string; name: string; visibility: Visibility
  snapshot: Buffer; count: number; lastSuccess: number; parsedAt: number
  etag: string; lastModified: string; failed: boolean
  nextAt: number; attemptedAt: number; lease: string
}
type Owner = { partnershipId: string; profileId: string; sources: Source[] }
type Download = typeof downloadCalendar
const invalid = () => new DuoDataError(400, 'Sprawdź dane planu zajęć.')
const gone = () => new DuoDataError(409, 'Plan lub Gniazdko uległo zmianie. Odśwież terminarz.')

function settings(body: Record<string, unknown>) {
  const name = typeof body.name === 'string' ? body.name.trim() || 'Plan zajęć' : 'Plan zajęć'
  const visibility = body.visibility ?? 'private'
  if (name.length > 48 || /[\r\n]/.test(name) ||
      (visibility !== 'private' && visibility !== 'busy' && visibility !== 'details')) throw invalid()
  checkCommunityText(name)
  return { name, visibility: visibility as Visibility }
}

async function owner(tx: Transaction, db: Firestore, uid: string, partnershipId: string) {
  const access = await requirePartnership(tx, db, uid)
  if (access.partnershipId !== partnershipId) throw gone()
  const ref = db.collection(SOURCES).doc(uid)
  const data = (await tx.get(ref)).data() as Owner | undefined
  if (data && (data.partnershipId !== partnershipId || data.profileId !== access.profileId)) throw gone()
  const state = data ?? { partnershipId, profileId: access.profileId, sources: [] }
  const save = () => {
    if (!state.sources.length) tx.delete(ref)
    else tx.set(ref, { ...state, nextAt: Math.min(...state.sources.map(s => s.nextAt)) })
  }
  return { access, sources: state.sources, save }
}

function unpack(source: Source): CalendarOccurrence[] {
  return JSON.parse(gunzipSync(source.snapshot, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8'))
}

async function fetchSnapshot(download: Download, url: string, previous?: Source) {
  // Re-expand recurrences daily even when a provider keeps its ETag forever.
  const reuse = previous && Date.now() - previous.parsedAt < 24 * HOUR
  const result = await download(url, reuse ? { etag: previous.etag, lastModified: previous.lastModified } : undefined)
  const now = Date.now()
  const success = { lastSuccess: now, failed: false, nextAt: now + 3 * HOUR, lease: '' }
  if (result.text === null && reuse) {
    return { ...success, snapshot: previous.snapshot, count: previous.count, parsedAt: previous.parsedAt,
      etag: result.etag || previous.etag, lastModified: result.lastModified || previous.lastModified }
  }
  try {
    if (!result.text) throw invalid()
    const items = parseCalendarFeed(result.text, new Date(now))
    checkCommunityText(items.map(item => [item.title, item.location]))
    const snapshot = gzipSync(JSON.stringify(items))
    if (snapshot.length > 260_000) throw invalid()
    return { ...success, snapshot, count: items.length, parsedAt: now,
      etag: result.etag || '', lastModified: result.lastModified || '' }
  } catch {
    throw new DuoDataError(422, 'Nie udało się odczytać planu. Sprawdź link iCalendar i zakres zajęć.')
  }
}

function checkNew(sources: Source[], url: string) {
  if (sources.some(s => s.url === url)) throw new DuoDataError(409, 'Ten plan jest już połączony.')
  if (sources.length >= 3) throw new DuoDataError(409, 'Możesz połączyć maksymalnie trzy plany.')
}

async function connect(db: Firestore, uid: string, pid: string, body: Record<string, unknown>, download: Download) {
  const url = normalizeCalendarUrl(body.url)
  const options = settings(body)
  await db.runTransaction(async tx => checkNew((await owner(tx, db, uid, pid)).sources, url), { readOnly: true })
  const snapshot = await fetchSnapshot(download, url)
  const source = { ...options, ...snapshot, attemptedAt: Date.now(), url, id: randomUUID() }
  await db.runTransaction(async tx => {
    const { sources, save } = await owner(tx, db, uid, pid)
    checkNew(sources, url)
    sources.push(source)
    save()
  })
}

async function sync(db: Firestore, uid: string, pid: string, trigger: 'open' | 'scheduled' | 'refresh', id: unknown, download: Download) {
  // A short lease keeps simultaneous app resumes and scheduled jobs from fetching twice.
  const lease = randomUUID()
  const { claimed, current } = await db.runTransaction(async tx => {
    const { sources, save, access } = await owner(tx, db, uid, pid)
    const now = Date.now()
    const manual = trigger === 'refresh'
    if (manual && !sources.some(s => s.id === id)) throw gone()
    const due = sources.filter(s => {
      if (manual && s.id !== id) return false
      if (s.lease && s.nextAt > now) return false
      if (manual) return now - s.attemptedAt >= 60_000
      return s.nextAt <= now || (trigger === 'open' && !s.failed && now - s.lastSuccess >= HOUR)
    })
    if (!due.length && manual) throw new DuoDataError(429, 'Odczekaj minutę przed kolejnym odświeżeniem.')
    // Most visits need no network fetch. Reuse this membership check and snapshot.
    if (!due.length && trigger === 'open') {
      return { claimed: due, current: await projection(tx, db, sources, access) }
    }
    for (const source of due) Object.assign(source, { lease, attemptedAt: now, nextAt: now + 90_000 })
    if (due.length) save()
    return { claimed: due, current: null }
  })
  if (!claimed.length) return current
  const changes = await Promise.all(claimed.map(async source => {
    try {
      return { id: source.id, update: await fetchSnapshot(download, source.url, source) }
    } catch {
      return { id: source.id, update: { failed: true, nextAt: Date.now() + RETRY, lease: '' } }
    }
  }))
  await db.runTransaction(async tx => {
    const { sources, save } = await owner(tx, db, uid, pid)
    for (const { id, update } of changes) {
      // Preserve current visibility and name. A removed/replaced source never comes back.
      const source = sources.find(s => s.id === id && s.lease === lease)
      if (source) Object.assign(source, update)
    }
    save()
  })
  return null
}

async function sharedSources(tx: Transaction, db: Firestore, access: PartnershipAccess) {
  const { partnership: pair, partnershipId, profileId } = access
  const peerId = pair.partner1_id === profileId ? pair.partner2_id : pair.partner1_id
  if (!peerId || peerId === profileId) return []
  const peer = (await tx.get(db.collection('profiles').doc(peerId))).data()
  if (!peer?.auth_user_id || peer.partnership_id !== partnershipId) return []
  const [member, doc] = await tx.getAll(db.collection('members').doc(peer.auth_user_id), db.collection(SOURCES).doc(peer.auth_user_id))
  const data = doc.data() as Owner | undefined
  if (member.get('partnership_id') !== partnershipId || member.get('profile_id') !== peerId ||
    data?.partnershipId !== partnershipId || data.profileId !== peerId) return []
  return data.sources.filter(s => s.visibility === 'busy' || s.visibility === 'details')
}

function project(sources: Source[], mine: boolean) {
  return sources.flatMap(source => {
    const busy = !mine && source.visibility === 'busy'
    return unpack(source).map(item => ({
      id: createHash('sha256').update(source.id + ':' + item.id).digest('hex').slice(0, 32),
      mine, start: item.start, end: item.end, dates: item.dates, title: busy ? 'Zajęcia' : item.title,
      location: busy ? '' : item.location, sourceId: mine ? source.id : null
    }))
  })
}

async function projection(tx: Transaction, db: Firestore, sources: Source[], access: PartnershipAccess) {
  const shared = await sharedSources(tx, db, access)
  return {
    sources: sources.map(({ id, name, visibility, lastSuccess, failed, count }) =>
      ({ id, name, visibility, lastSuccess, failed, count })),
    events: [...project(sources, true), ...project(shared, false)]
  }
}

export async function manageCalendarSources(db: Firestore, uid: string, body: Record<string, unknown>, download: Download = downloadCalendar) {
  const { action, partnershipId: pid, id } = body
  if (typeof pid !== 'string' || !pid) throw invalid()
  if (action === 'connect') await connect(db, uid, pid, body, download)
  else if (action === 'refresh' || action === 'open') {
    const current = await sync(db, uid, pid, action, id, download)
    if (current) return current
  } else if (action === 'disconnect' || action === 'change') {
    await db.runTransaction(async tx => {
      const { sources, save } = await owner(tx, db, uid, pid)
      const index = sources.findIndex(s => s.id === id)
      if (index < 0) throw gone()
      if (action === 'disconnect') sources.splice(index, 1)
      else Object.assign(sources[index], settings(body))
      save()
    })
  } else if (action !== 'list') throw invalid()
  return db.runTransaction(async tx => {
    const { sources, access } = await owner(tx, db, uid, pid)
    return projection(tx, db, sources, access)
  }, { readOnly: true })
}

export async function syncDueCalendarSources(db: Firestore, download: Download = downloadCalendar) {
  const due = await db.collection(SOURCES).where('nextAt', '<=', Date.now()).orderBy('nextAt').select('partnershipId').limit(80).get()
  const queue = [...due.docs]
  const deadline = Date.now() + 210_000
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && Date.now() < deadline) {
      const doc = queue.shift()!
      try {
        await sync(db, doc.id, doc.get('partnershipId'), 'scheduled', null, download)
      } catch (error) {
        // Never log provider errors, private URLs or event data.
        if (!(error instanceof DuoDataError)) console.warn('[calendar] Nie udało się odświeżyć źródła.')
      }
    }
  }))
}
