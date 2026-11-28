import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'

export const LAST_FM_CALLBACK_PATH = '/auth/lastfm/callback'
const APP_CALLBACK = 'com.belka.duonest://lastfm/callback'
const STORAGE_KEY = 'duonest_lastfm_login'
const STATE_PATTERN = /^[a-f0-9]{48}$/

interface PendingLastFmLogin {
  uid: string
  state: string
  target: 'settings' | 'onboarding'
  service?: string
  expiresAt: number
}

export function prepareLastFmLogin(
  authorizationUrl: string, callbackOrigin: string, native: boolean, uid: string,
  target: PendingLastFmLogin['target'], service?: string
) {
  const authorization = new URL(authorizationUrl)
  if (authorization.origin !== 'https://www.last.fm' || authorization.pathname !== '/api/auth/') {
    throw new Error('Nieprawidłowy adres logowania Last.fm.')
  }

  const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('')
  const callback = new URL(LAST_FM_CALLBACK_PATH, callbackOrigin)
  callback.searchParams.set('state', state)
  if (native) callback.searchParams.set('native', '1')
  authorization.searchParams.set('cb', callback.href)
  saveToStorage(STORAGE_KEY, { uid, state, target, service, expiresAt: Date.now() + 15 * 60_000 })
  return authorization.href
}

export function readLastFmReturn(state: unknown, token: unknown) {
  if (typeof state !== 'string' || !STATE_PATTERN.test(state)) return null
  if (token == null) return { state }
  if (typeof token !== 'string' || !/^[a-f0-9]{32}$/i.test(token)) return null
  return { state, token }
}

export function pendingLastFmLogin(state: string) {
  const pending = loadFromStorage<PendingLastFmLogin | null>(STORAGE_KEY, null)
  return pending?.state === state && pending.expiresAt > Date.now() ? pending : null
}

export function clearLastFmLogin(state: string) {
  if (pendingLastFmLogin(state)) saveToStorage(STORAGE_KEY, null)
}

export function lastFmAppReturnUrl(result: NonNullable<ReturnType<typeof readLastFmReturn>>) {
  const callback = new URL(APP_CALLBACK)
  callback.searchParams.set('state', result.state)
  if (result.token) callback.searchParams.set('token', result.token)
  return callback.href
}

export function parseLastFmAppReturn(url: string) {
  try {
    const callback = new URL(url)
    if (`${callback.protocol}//${callback.host}${callback.pathname}` !== APP_CALLBACK || callback.username || callback.password) return null
    return readLastFmReturn(callback.searchParams.get('state'), callback.searchParams.get('token'))
  } catch {
    return null
  }
}
