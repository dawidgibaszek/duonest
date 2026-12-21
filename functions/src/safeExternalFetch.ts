import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { Agent, fetch as undiciFetch } from 'undici'

const blockedAddresses = new BlockList()
const globalIpv6Addresses = new BlockList()
globalIpv6Addresses.addSubnet('2000::', 3, 'ipv6')

for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4')
}

for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6')
}

interface SafeFetchOptions {
  headers?: HeadersInit
  timeoutMs?: number
  maxBytes?: number
}

interface SafeFetchResponse {
  status: number
  ok: boolean
  headers: Headers
  text: () => Promise<string>
}

const isBlockedAddress = (address: string, family: number) => {
  if (family === 4) return blockedAddresses.check(address, 'ipv4')
  if (family !== 6) return true

  // If address is IPv4-mapped IPv6 (::ffff:x.x.x.x), check the embedded IPv4
  if (address.toLowerCase().startsWith('::ffff:')) {
    const ipv4Part = address.slice(7)
    if (isIP(ipv4Part) === 4) {
      return blockedAddresses.check(ipv4Part, 'ipv4')
    }
  }

  return !globalIpv6Addresses.check(address, 'ipv6') || blockedAddresses.check(address, 'ipv6')
}

// Callers already parse the URL, so the hostname has normalized IP literals.
export function isBlockedExternalHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || host === 'localhost' || host === 'instance-data' ||
      /\.(?:localhost|local|internal|localdomain|lan|corp|home)\.?$/.test(host)) return true
  const family = isIP(host)
  return family !== 0 && isBlockedAddress(host, family)
}

const resolvePublicAddress = async (hostname: string) => {
  const normalizedHost = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!normalizedHost || normalizedHost.includes('%')) {
    throw new Error('Nieprawidłowy host docelowy.')
  }

  const literalFamily = isIP(normalizedHost)
  const addresses = literalFamily
    ? [{ address: normalizedHost, family: literalFamily }]
    : await lookup(normalizedHost, { all: true, verbatim: true })

  if (addresses.length === 0 || addresses.some(entry => isBlockedAddress(entry.address, entry.family))) {
    throw new Error('Adres URL wskazuje na niedozwolony lub prywatny adres IP.')
  }

  // Prefer IPv4 address for maximum outbound routing reliability in cloud/serverless environments
  const selectedAddress = addresses.find(entry => entry.family === 4) || addresses[0]

  return { normalizedHost, address: selectedAddress }
}

export async function readLimitedResponseText(
  response: Pick<Awaited<ReturnType<typeof undiciFetch>>, 'headers' | 'body'>,
  maxBytes: number
) {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel()
    throw new Error('Odpowiedź strony przekracza dozwolony rozmiar.')
  }

  const reader = response.body?.getReader()
  if (!reader) return ''

  const decoder = new TextDecoder()
  const chunks: string[] = []
  let byteLength = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      byteLength += value.byteLength
      if (byteLength > maxBytes) {
        await reader.cancel()
        throw new Error('Odpowiedź strony przekracza dozwolony rozmiar.')
      }
      chunks.push(decoder.decode(value, { stream: true }))
    }
    return chunks.join('') + decoder.decode()
  } finally {
    reader.releaseLock()
  }
}

export async function fetchPublicUrl(urlInput: string | URL, options: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const url = new URL(urlInput)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Dozwolone są wyłącznie publiczne adresy HTTP/HTTPS bez danych logowania.')
  }

  const maxBytes = Math.max(1, options.maxBytes ?? 1_500_000)
  const controller = new AbortController()
  const timeout = setTimeout(() => {
    controller.abort(new DOMException('Przekroczono czas pobierania strony.', 'TimeoutError'))
  }, Math.max(1, options.timeoutMs ?? 8000))

  let dispatcher: Agent | undefined
  try {
    const { normalizedHost, address } = await Promise.race([
      resolvePublicAddress(url.hostname),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
      })
    ])
    controller.signal.throwIfAborted()
    dispatcher = new Agent({
      connect: {
        lookup: (requestedHost: string, lookupOptions: any, callback: (...args: any[]) => void) => {
          if (requestedHost.toLowerCase() !== normalizedHost) {
            callback(new Error('Host połączenia różni się od zweryfikowanego hosta.'))
            return
          }

          if (lookupOptions?.all) {
            callback(null, [address])
          } else {
            callback(null, address.address, address.family)
          }
        }
      }
    } as any)
    const response = await undiciFetch(url, {
      method: 'GET',
      headers: options.headers,
      signal: controller.signal,
      redirect: 'manual',
      dispatcher
    } as any)

    if (!response.ok) await response.body?.cancel()
    const text = response.ok ? await readLimitedResponseText(response, maxBytes) : ''

    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      text: async () => text
    }
  } finally {
    clearTimeout(timeout)
    await dispatcher?.close().catch(() => {})
  }
}
