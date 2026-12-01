import {
  decodeHtmlEntities,
  formatSiteName,
  cleanProductTitle,
  isGenericTitle,
  isGenericLogo,
  extractTitleFromUrl
} from './wishlistParser'
import { fetchPublicUrl } from './safeExternalFetch'

export interface ScrapedProductData {
  title: string
  price: string | null
  currency: string
  image_url: string | null
  site_name: string
  url: string
}

type JsonRecord = Record<string, unknown>
type Attributes = Record<string, string>

const asRecord = (value: unknown): JsonRecord | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : undefined
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null ? [] : [value]

function attributes(tag: string): Attributes {
  const values: Attributes = Object.create(null)
  for (const match of tag.matchAll(/([^\s=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    values[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4])
  }
  return values
}

function jsonObjects(roots: unknown[]): JsonRecord[] {
  const result: JsonRecord[] = []
  const pending = [...roots].reverse()
  while (pending.length) {
    const value = pending.pop()
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) pending.push(value[i])
    } else {
      const row = asRecord(value)
      if (!row) continue
      result.push(row)
      const children = Object.values(row)
      for (let i = children.length - 1; i >= 0; i--) pending.push(children[i])
    }
  }
  return result
}

function currencyCode(value: unknown): string {
  const raw = text(value).toUpperCase()
  if (/^[A-Z]{3}$/.test(raw)) return raw
  if (raw === '\u20ac') return 'EUR'
  if (raw === '\u00a3') return 'GBP'
  if (raw === '$' || raw === 'US$') return 'USD'
  if (raw === 'Z\u0141') return 'PLN'
  return ''
}

function readPrice(value: unknown, currency?: unknown) {
  const raw = typeof value === 'number' ? String(value) : text(value)
  const match = raw.match(/^([A-Z]{3}|zł|US\$|[\u20ac\u00a3$])?\s*(\d[\d.,\s]*?)\s*([A-Z]{3}|zł|US\$|[\u20ac\u00a3$])?$/i)
  if (!match) return null
  let amount = match[2].replace(/\s/g, '')
  const lastSeparator = Math.max(amount.lastIndexOf('.'), amount.lastIndexOf(','))
  const decimals = amount.length - lastSeparator - 1
  if (lastSeparator >= 0 && decimals >= 1 && decimals <= 2) {
    const whole = amount.slice(0, lastSeparator)
    if (!/^(?:\d+|\d{1,3}(?:[.,]\d{3})+)$/.test(whole)) return null
    amount = whole.replace(/[.,]/g, '') + '.' + amount.slice(lastSeparator + 1)
  } else if (lastSeparator >= 0 && decimals === 3 && /^\d{1,3}(?:[.,]\d{3})+$/.test(amount)) {
    amount = amount.replace(/[.,]/g, '')
  }
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) return null
  return { price: amount, currency: currencyCode(currency) || currencyCode(match[1] || match[3]) }
}

function productImage(value: unknown, baseUrl: string): string | null {
  const raw = text(value)
  if (!raw) return null
  try {
    const url = new URL(decodeHtmlEntities(raw), baseUrl)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || isPrivateHost(url.hostname)) return null
    if (url.pathname === '/' || /(?:\b(?:placeholder|sprite|spacer|favicon|pixel|1x1)\b|\.svg$)/i.test(url.pathname) ||
        isGenericLogo(url.href) || /(?:^|[\/_-])logo(?:[\/_.-]|$)/i.test(url.pathname)) return null
    return url.href
  } catch {
    return null
  }
}

function srcsetImages(value: string) {
  return value.split(/,\s+/).map(item => {
    const [url, size] = item.trim().split(/\s+/)
    return { url, size: Number.parseFloat(size) || 0 }
  }).sort((a, b) => b.size - a.size).map(({ url }) => url)
}

export function parseProductPage(html: string, pageUrl: string) {
  const schemas: unknown[] = []
  const states: unknown[] = []
  const markup = html.replace(/<(script|style)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>/gi, (_, kind, tag, body) => {
    if (kind.toLowerCase() !== 'script') return ''
    const attrs = attributes(tag)
    const type = attrs.type?.toLowerCase().split(';')[0]
    if (type !== 'application/ld+json' && type !== 'application/json' && attrs.id !== '__NEXT_DATA__') return ''
    try {
      const data = JSON.parse(body)
      ;(type === 'application/ld+json' ? schemas : states).push(data)
    } catch { /* Invalid metadata is optional. */ }
    return ''
  })
  const tags = markup.matchAll(/<(meta|link|img|source|span|div|strong|p|data)\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi)
  const meta = new Map<string, string[]>()
  const matchingImages: string[] = []
  const otherImages: string[] = []
  let dataPrice: ReturnType<typeof readPrice> = null
  for (const match of tags) {
    const [tag, kind] = match
    const attrs = attributes(tag)
    const label = (attrs.property || attrs.name || attrs.itemprop || '').toLowerCase()
    let content = attrs.content || attrs.href || attrs.src || attrs.value
    if (!content && (label === 'price' || label === 'pricecurrency')) {
      const start = match.index + tag.length
      content = decodeHtmlEntities(markup.slice(start, start + 80).match(/^([^<]{1,60})<\//)?.[1] || '')
    }
    if (label && content) {
      const values = meta.get(label)
      if (values) values.push(content)
      else meta.set(label, [content])
    }
    if (attrs.rel?.toLowerCase() === 'image_src' && attrs.href) otherImages.push(attrs.href)

    const hint = [attrs.class, attrs.id, attrs['data-testid']].join(' ')
    const isGallery = /product[-_ ](?:image|gallery|photo|media)|gallery|zoom|pdp|woocommerce|primary/i.test(hint)
    if (/^(img|source)$/i.test(kind) && (isGallery || label === 'image')) {
      matchingImages.push(attrs['data-zoom-image'], ...srcsetImages(attrs['data-srcset'] || attrs.srcset || ''),
        attrs['data-src'], attrs['data-lazy-src'], attrs.src)
    }
    const priceValue = attrs['data-product-price'] || attrs['data-price']
    if (priceValue && (attrs['data-product-price'] || /price|product|pdp/i.test(hint))) {
      dataPrice ??= readPrice(priceValue, attrs['data-currency'])
    }
  }

  const getMeta = (...keys: string[]) => keys.flatMap(key => meta.get(key) || []).find(Boolean) || ''
  const nodes = jsonObjects(schemas)
  const nodeById = new Map(nodes.filter(row => text(row['@id']) && Object.keys(row).length > 1).map(row => [text(row['@id']), row]))
  const resolve = (value: unknown) => {
    const row = asRecord(value)
    return row && Object.keys(row).length === 1 ? nodeById.get(text(row['@id'])) || row : row
  }
  const mainEntities = new Set(nodes.flatMap(row => list(row.mainEntity).map(resolve).filter(Boolean)))
  const products = nodes.filter(row => list(row['@type']).some(type => /(?:^|[/#])Product(?:Group|Model)?$/i.test(text(type))))
  const currentPage = new URL(pageUrl)
  const matchesPage = (value: unknown) => {
    try {
      const url = new URL(text(value) || 'about:blank', pageUrl)
      return url.hostname === currentPage.hostname &&
        url.pathname.replace(/\/$/, '') === currentPage.pathname.replace(/\/$/, '')
        ? url.search === currentPage.search ? 2 : 1 : 0
    } catch { return 0 }
  }
  const rank = (row: JsonRecord) => matchesPage(row.url || row['@id']) * 4 + Number(mainEntities.has(row)) * 3 +
    Number(list(row['@type']).some(type => /(?:^|[/#])Product$/i.test(text(type))))
  const product = products.sort((a, b) => rank(b) - rank(a))[0]
  const offers = list(product?.offers).map(resolve).filter(row => row != null)
  offers.sort((a, b) => matchesPage(b.url) - matchesPage(a.url))
  const metaCurrency = getMeta('product:price:currency', 'og:price:currency', 'pricecurrency', 'currency')
  const schemaPrice = offers.map(offer => {
    const currency = offer.priceCurrency || product?.priceCurrency || metaCurrency
    return readPrice(offer.price ?? offer.lowPrice, currency) ||
      list(offer.priceSpecification).map(resolve).map(spec => readPrice(spec?.price, spec?.priceCurrency || currency)).find(Boolean)
  }).find(Boolean)

  const pageTitle = getMeta('og:title', 'twitter:title') ||
    markup.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, '').trim() ||
    markup.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1] || ''
  const imageValues = (value: unknown) => list(value).flatMap(item => {
    if (typeof item === 'string') return [item]
    const row = resolve(item)
    return [text(row?.contentUrl), text(row?.url), text(row?.src)]
  })
  const titleKey = (value: unknown) => cleanProductTitle(text(value)).toLowerCase()
  const referenceTitle = titleKey(product?.name || pageTitle)
  const hydrated = jsonObjects(states).find(row =>
    (matchesPage(row.url) > 0 || (referenceTitle && titleKey(row.name || row.title) === referenceTitle)) &&
    (row.image || row.images || row.featuredImage) &&
    (row.currentPrice != null || row.price != null || row.formattedPrice != null))
  const hydrationPrice = asRecord(hydrated?.currentPrice ?? hydrated?.price)
  const fromHydration = readPrice(
    hydrated?.formattedPrice ?? hydrationPrice?.amount ?? hydrationPrice?.value ?? hydrated?.currentPrice ?? hydrated?.price,
    hydrationPrice?.currencyCode || hydrationPrice?.currency || hydrated?.currency || metaCurrency
  )

  const textPrice = markup.match(/<([a-z0-9]+)\b[^>]*class=["'][^"']*(?:product-price|current-price|woocommerce-Price-amount|price__value)[^"']*["'][^>]*>([^<]{1,60})<\/\1>/i)
  const ceneoPrice = markup.match(/<span class="value">\s*([0-9\s.]+)\s*<\/span>\s*<span class="penny">\s*([,0-9]+)\s*<\/span>/i)
  const offer = schemaPrice ||
    readPrice(getMeta('product:price:amount', 'og:price:amount', 'price'), metaCurrency) ||
    fromHydration || dataPrice ||
    readPrice(ceneoPrice ? ceneoPrice[1] + ceneoPrice[2] : '', 'PLN') ||
    readPrice(decodeHtmlEntities(textPrice?.[2] || ''), metaCurrency)
  const images = [
    ...imageValues(product?.image), ...imageValues(hydrated?.image || hydrated?.images || hydrated?.featuredImage),
    ...matchingImages, ...otherImages, ...(meta.get('og:image:secure_url') || []),
    ...(meta.get('og:image') || []), ...(meta.get('og:image:url') || []),
    ...imageValues(getMeta('image', 'twitter:image', 'twitter:image:src'))
  ]
  return {
    title: text(product?.name) || pageTitle,
    imageUrl: images.map(image => productImage(image, pageUrl)).find(Boolean) || null,
    price: offer?.price || null,
    currency: offer?.currency || currencyCode(metaCurrency),
    siteName: getMeta('og:site_name')
  }
}

async function shopifyProductFallback(html: string, pageUrl: URL, currency: string, timeoutMs: number) {
  const path = pageUrl.pathname.replace(/\/$/, '')
  if (timeoutMs < 1200 || !/\/products\/[^/]+$/i.test(path) ||
      !/(?:cdn\.shopify\.com|Shopify\.shop\s*=|<meta[^>]+content=["']Shopify["'])/i.test(html)) return null

  const endpoint = new URL(pageUrl)
  endpoint.pathname = path + '.js'
  endpoint.search = ''
  endpoint.hash = ''
  try {
    const response = await fetchPublicUrl(endpoint, { timeoutMs: Math.min(timeoutMs, 2200), maxBytes: 120_000 })
    if (!response.ok) return null
    const product = asRecord(JSON.parse(await response.text()))
    if (!product || !text(product.title) || !Array.isArray(product.variants)) return null
    const variantId = pageUrl.searchParams.get('variant')
    const variant = product.variants.map(asRecord).find(row => variantId && String(row?.id) === variantId)
    if (variantId && !variant) return null
    const amount = variant?.price ?? product.price
    const shopCurrency = currency || currencyCode(html.match(/Shopify\.currency\s*=\s*\{[^}]*?"active"\s*:\s*"([A-Z]{3})"/)?.[1])
    return {
      title: text(product.title),
      imageUrl: productImage(asRecord(variant?.featured_image)?.src || product.featured_image || list(product.images)[0], pageUrl.href),
      price: shopCurrency && typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0
        ? (amount / 100).toFixed(2) : null,
      currency: shopCurrency
    }
  } catch {
    return null
  }
}

function isPrivateHost(hostname: string): boolean {
  let host = hostname.toLowerCase().trim()

  // Strip IPv6 brackets if present
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1)
  }

  // Common loopback, internal domains and cloud metadata names
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan') ||
    host.endsWith('.corp') ||
    host.endsWith('.home') ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host === 'instance-data'
  ) {
    return true
  }

  // Integer IP notation (e.g., 2130706433 = 127.0.0.1)
  if (/^\d+$/.test(host)) {
    const num = parseInt(host, 10)
    if (!isNaN(num) && num >= 0 && num <= 4294967295) {
      const b1 = (num >>> 24) & 255
      const b2 = (num >>> 16) & 255
      if (b1 === 127 || b1 === 10 || b1 === 0) return true
      if (b1 === 169 && b2 === 254) return true
      if (b1 === 172 && b2 >= 16 && b2 <= 31) return true
      if (b1 === 192 && b2 === 168) return true
    }
  }

  // Hexadecimal notation (e.g. 0x7f000001)
  if (/^0x[0-9a-f]+$/i.test(host)) {
    const num = parseInt(host, 16)
    if (!isNaN(num) && num >= 0 && num <= 4294967295) {
      const b1 = (num >>> 24) & 255
      const b2 = (num >>> 16) & 255
      if (b1 === 127 || b1 === 10 || b1 === 0) return true
      if (b1 === 169 && b2 === 254) return true
      if (b1 === 172 && b2 >= 16 && b2 <= 31) return true
      if (b1 === 192 && b2 === 168) return true
    }
  }

  // IPv4 dotted notation (including octal or decimal parts)
  const ipv4Parts = host.split('.')
  if (ipv4Parts.length === 4) {
    const parsedOctets = ipv4Parts.map(part => {
      if (part.startsWith('0x') || part.startsWith('0X')) return parseInt(part, 16)
      if (part.startsWith('0') && part.length > 1) return parseInt(part, 8)
      return parseInt(part, 10)
    })

    if (parsedOctets.every(o => !isNaN(o) && o >= 0 && o <= 255)) {
      const [oct1, oct2] = parsedOctets
      if (oct1 === 10) return true // 10.0.0.0/8
      if (oct1 === 127) return true // 127.0.0.0/8
      if (oct1 === 169 && oct2 === 254) return true // 169.254.0.0/16 Link-local / AWS metadata
      if (oct1 === 172 && oct2 >= 16 && oct2 <= 31) return true // 172.16.0.0/12
      if (oct1 === 192 && oct2 === 168) return true // 192.168.0.0/16
      if (oct1 === 0) return true // 0.0.0.0/8
      if (oct1 === 100 && oct2 === 100) return true // Carrier-grade NAT / Alibaba metadata
    }
  }

  // IPv6 checks (loopback, link-local, ULA, IPv4-mapped)
  if (host.includes(':')) {
    if (host === '::1' || host === '::') return true
    if (host.startsWith('fe80:') || host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) return true
    if (host.startsWith('fc00:') || host.startsWith('fd')) return true
    if (host.startsWith('::ffff:')) {
      const mappedIpv4 = host.replace('::ffff:', '')
      return isPrivateHost(mappedIpv4)
    }
  }

  return false
}

export async function processScrape(rawUrl: string): Promise<{
  success: boolean
  data?: ScrapedProductData
  notice?: string
  error?: string
  fallback?: ScrapedProductData
}> {
  if (!rawUrl || !rawUrl.trim()) {
    return {
      success: false,
      error: 'Brak podanego adresu URL'
    }
  }

  let targetUrl = rawUrl.trim()
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = 'https://' + targetUrl
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(targetUrl)
  } catch (err) {
    return {
      success: false,
      error: 'Niepoprawny format adresu URL'
    }
  }

  // SSRF Protection: only allow standard http/https schemes and public hostnames
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    return {
      success: false,
      error: 'Dozwolone są wyłącznie protokoły HTTP oraz HTTPS'
    }
  }

  if (isPrivateHost(parsedUrl.hostname)) {
    return {
      success: false,
      error: 'Podany adres URL jest niedozwolony ze względów bezpieczeństwa.'
    }
  }

  const siteDomain = parsedUrl.hostname.replace(/^www\./i, '')
  const friendlySiteName = formatSiteName(parsedUrl.hostname)
  try {
    let currentUrl = parsedUrl.href
    let redirectCount = 0
    let response: Awaited<ReturnType<typeof fetchPublicUrl>> | null = null
    const deadline = Date.now() + 8500

    // Safe redirect-following loop with per-hop SSRF validation
    while (redirectCount <= 4 && Date.now() < deadline) {
      const res = await fetchPublicUrl(currentUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-User': '?1',
          'Upgrade-Insecure-Requests': '1'
        },
        timeoutMs: Math.min(6500, deadline - Date.now()),
        maxBytes: 1_500_000
      })

      // Inspect redirect response
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        if (!location) break
        const nextUrl = new URL(location, currentUrl)
        if (!['http:', 'https:'].includes(nextUrl.protocol) || isPrivateHost(nextUrl.hostname)) {
          return {
            success: false,
            error: 'Niedozwolony cel przekierowania ze względów bezpieczeństwa.'
          }
        }
        currentUrl = nextUrl.href
        redirectCount++
        continue
      }

      response = res
      break
    }

    if (!response || !response.ok) {
      throw new Error(`HTTP ${response?.status || 500}`)
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml') && !contentType.includes('text/plain')) {
      throw new Error('Nieobsługiwany typ zawartości strony')
    }

    const finalUrl = new URL(currentUrl)
    const html = await response.text()
    const product = parseProductPage(html, currentUrl)
    const selectedVariant = finalUrl.searchParams.has('variant')
    const supplement = selectedVariant || !product.price || !product.imageUrl
      ? await shopifyProductFallback(html, finalUrl, product.currency, deadline - Date.now())
      : null
    const price = (selectedVariant && supplement?.price) || product.price || supplement?.price || null
    const imageUrl = (selectedVariant && supplement?.imageUrl) || product.imageUrl || supplement?.imageUrl || null
    let title = cleanProductTitle(product.title || supplement?.title || '')
    const slugTitle = extractTitleFromUrl(finalUrl) || extractTitleFromUrl(parsedUrl)

    if (isGenericTitle(title) && slugTitle) {
      title = slugTitle
    } else if (slugTitle && slugTitle.length > (title || '').length && !title.includes(' ')) {
      title = slugTitle
    }

    return {
      success: true,
      data: {
        title: title || slugTitle || '',
        price,
        currency: product.currency || supplement?.currency || 'PLN',
        image_url: imageUrl,
        site_name: product.siteName || formatSiteName(finalUrl.hostname),
        url: parsedUrl.href
      },
      notice: !price || !imageUrl ? 'Pobrano część danych. Uzupełnij brakujące szczegóły.' : undefined
    }
  } catch (err: any) {
    const slugTitle = extractTitleFromUrl(parsedUrl)
    return {
      success: true,
      data: {
        title: slugTitle || '',
        price: null,
        currency: 'PLN',
        image_url: null,
        site_name: friendlySiteName || siteDomain,
        url: parsedUrl.href
      },
      notice: `Rozpoznano sklep ${friendlySiteName || 'internetowy'}! Uzupełnij brakujące szczegóły marzenia.`
    }
  }
}
