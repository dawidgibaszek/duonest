import {
  createError, defineEventHandler, deleteCookie, getCookie, getRequestHeader, getRequestHost,
  getRequestProtocol, readRawBody, sendNoContent, setCookie, setResponseHeader, setResponseStatus
} from 'h3'
import { PET_WARDROBE_LIMITS } from '../functions/src/petWardrobe'

const production = 'https://duonestapp.pl'
const devCookie = 'duonest_admin_dev'
const loopbackHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i
const loopbackPeers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const allowedRequests = new Set([
  'GET/dashboard', 'GET/ios-settings', 'GET/analytics', 'GET/analytics-live', 'GET/history',
  'GET/pet-wardrobe', 'GET/pet-wardrobe/users', 'GET/pet-wardrobe/grants', 'PUT/pet-wardrobe/grants',
  'GET/pet-wardrobe/pairs',
  'PUT/pet-wardrobe/grants/all', 'PUT/pet-wardrobe/grants/filtered',
  'PUT/ios-settings', 'POST/session', 'DELETE/session'
])
const wardrobeItemAction = /^pet-wardrobe\/items\/[a-z][a-z0-9_]{0,47}$/

export default defineEventHandler(async event => {
  const action = event.path.split('?')[0].match(/^\/api\/admin\/([a-z0-9_-]+(?:\/[a-z0-9_-]+)*)\/?$/)?.[1]
  if (!/^\/api\/admin(?:[/?]|$)/i.test(event.path)) return
  const method = event.method
  const editsWardrobeItem = (method === 'PUT' || method === 'DELETE') && Boolean(action && wardrobeItemAction.test(action))
  const host = getRequestHost(event, { xForwardedHost: false })
  const peer = event.node.req.socket.remoteAddress
  if (!loopbackHost.test(host) || !loopbackPeers.has(peer ?? '') ||
    !(editsWardrobeItem || allowedRequests.has(`${method}/${action}`))) throw createError({ statusCode: 404 })

  const protocol = getRequestProtocol(event, { xForwardedProto: false })
  const origin = getRequestHeader(event, 'origin')
  const localOrigin = `${protocol}://${host}`
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  if (origin ? origin !== localOrigin : method !== 'GET') {
    throw createError({ statusCode: 403 })
  }

  // Forward only credentials for this panel. The production API still verifies roles and sessions.
  const headers = new Headers({ Origin: production })
  if (method === 'POST' && action === 'session') {
    const authorization = getRequestHeader(event, 'authorization')
    if (authorization) headers.set('Authorization', authorization)
  }
  const session = getCookie(event, devCookie)
  if (session && session.length <= 4096 && /^[A-Za-z0-9_.-]+$/.test(session)) {
    headers.set('Cookie', '__session=' + session)
  }

  let body: string | undefined
  if (method === 'PUT') {
    body = await readRawBody(event)
    if (!body || Buffer.byteLength(body) > (editsWardrobeItem ? PET_WARDROBE_LIMITS.maxRequestBytes : 4096)) {
      throw createError({ statusCode: 400 })
    }
    headers.set('Content-Type', 'application/json')
  }

  let upstream: Response
  try {
    const search = new URLSearchParams()
    const incoming = new URL(event.path, localOrigin)
    if ((action === 'pet-wardrobe' || editsWardrobeItem) && incoming.searchParams.get('assets') === 'storage') {
      search.set('assets', 'storage')
    }
    if ((action === 'pet-wardrobe' || editsWardrobeItem) && incoming.searchParams.get('rendering') === 'catalog') {
      search.set('rendering', 'catalog')
    }
    if (action === 'analytics' || action === 'analytics-live') {
      for (const key of (action === 'analytics' ? ['days', 'platform', 'version', 'mode'] : ['platform'])) {
        const value = incoming.searchParams.get(key)
        if (value !== null) search.set(key, value)
      }
    }
    if (action === 'pet-wardrobe/grants' && method === 'GET') {
      const email = incoming.searchParams.get('email')
      if (email && email.length <= 254) search.set('email', email)
      const uid = incoming.searchParams.get('uid')
      if (uid && uid.length <= 128) search.set('uid', uid)
      const pairId = incoming.searchParams.get('pairId')
      if (pairId && pairId.length <= 128) search.set('pairId', pairId)
    }
    if (action === 'pet-wardrobe/users' || action === 'pet-wardrobe/pairs') {
      for (const [key, maxLength] of [['q', 254], ['status', 16], ['cursor', 4096]] as const) {
        const value = incoming.searchParams.get(key)
        if (value && value.length <= maxLength) search.set(key, value)
      }
    }
    const url = new URL(`/api/admin/${action}`, production)
    url.search = search.toString()
    const timeout = editsWardrobeItem && method === 'DELETE' ? 60_000
      : ['pet-wardrobe/users', 'pet-wardrobe/pairs', 'pet-wardrobe/grants/all', 'pet-wardrobe/grants/filtered', 'analytics'].includes(action ?? '') ? 20_000 : 10_000
    upstream = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(timeout) })
  } catch {
    throw createError({ statusCode: 502 })
  }

  const cookieOptions = { httpOnly: true, secure: protocol === 'https', sameSite: 'strict', path: '/api/admin' } as const
  if (action === 'session' && upstream.ok) {
    if (method === 'DELETE') {
      deleteCookie(event, devCookie, cookieOptions)
    } else {
      const cookie = upstream.headers.get('set-cookie') ?? ''
      const token = cookie.match(/^__session=([A-Za-z0-9_.-]{1,4096});/i)?.[1]
      const maxAge = Number(cookie.match(/;\s*Max-Age=(\d+)/i)?.[1])
      if (!token || !Number.isSafeInteger(maxAge) || maxAge < 1) throw createError({ statusCode: 502 })
      setCookie(event, devCookie, token, { ...cookieOptions, maxAge })
    }
  }

  if (upstream.status === 204) return sendNoContent(event, upstream.status)
  setResponseStatus(event, upstream.status)
  setResponseHeader(event, 'Content-Type', upstream.headers.get('content-type') ?? 'application/json')
  return await upstream.text()
})
