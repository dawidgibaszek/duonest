import { isIP } from 'node:net'
import { DuoDataError } from './partnershipAccess'
import { fetchPublicUrl } from './safeExternalFetch'

type Validators = { etag?: string; lastModified?: string }
const invalidLink = () => new DuoDataError(400, 'Wklej bezpośredni link HTTPS lub WebCal do kalendarza.')
const unavailable = () => new DuoDataError(502, 'Nie udało się pobrać kalendarza. Sprawdź link i spróbuj ponownie.')

export function normalizeCalendarUrl(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw.length > 4096 || !/^(?:webcal|https):\/\/[^/?#]+/i.test(raw) || /[\x00-\x20\\\x7f]/.test(raw)) {
    throw invalidLink()
  }
  let url: URL
  try {
    url = new URL(raw.replace(/^webcal:/i, 'https:'))
  } catch {
    throw invalidLink()
  }
  const host = url.hostname
  const labels = host.split('.')
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(host) ||
      labels.length < 2 || host.length > 253 || /\.(localhost|local|internal|localdomain|arpa|onion)$/.test(host) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw invalidLink()
  }
  url.hash = ''
  if (url.href.length > 4096) throw invalidLink()
  return url.href
}

function safeValidators({ etag, lastModified }: Validators): Validators {
  const result: Validators = {}
  if (etag && etag.length <= 512 && /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(etag)) result.etag = etag
  if (lastModified && lastModified.length === 29 && new Date(lastModified).toUTCString() === lastModified) {
    result.lastModified = lastModified
  }
  return result
}

export async function downloadCalendar(url: string, validators: Validators = {}): Promise<{ text: string | null } & Validators> {
  const target = normalizeCalendarUrl(url)
  const previous = safeValidators(validators)
  const headers: Record<string, string> = { Accept: 'text/calendar, text/plain;q=0.8, */*;q=0.1' }
  if (previous.etag) headers['If-None-Match'] = previous.etag
  if (previous.lastModified) headers['If-Modified-Since'] = previous.lastModified

  // fetchPublicUrl pins a verified public address and caps decoded bytes. Its
  // transfer timeout starts after DNS, so also bound the caller's total wait.
  let timer: ReturnType<typeof setTimeout>
  try {
    const response = await Promise.race([
      fetchPublicUrl(target, { headers, maxBytes: 2 * 1024 * 1024, timeoutMs: 8000 }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(unavailable()), 10000) })
    ])
    const current = safeValidators({
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified')
    })
    if (response.status === 304 && (previous.etag || previous.lastModified)) {
      return { text: null, ...previous, ...current }
    }
    // Never follow redirects with a private subscription URL or accept a partial snapshot.
    if (response.status !== 200) throw unavailable()
    const text = await response.text()
    if (!/^\s*BEGIN:VCALENDAR[ \t]*[\r\n]/i.test(text)) throw unavailable()
    return { text, ...current }
  } catch {
    // URL query strings can contain credentials. Do not propagate provider errors.
    throw unavailable()
  } finally {
    clearTimeout(timer)
  }
}
