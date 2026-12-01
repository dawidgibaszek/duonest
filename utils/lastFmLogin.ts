import { loadFromStorage, saveToStorage } from '~/composables/duo/utils'
import { LAST_FM_APP_CALLBACK, LAST_FM_CALLBACK_PATH, readLastFmReturn } from '~/functions/src/lastFmHandoff'

export { LAST_FM_CALLBACK_PATH, lastFmAppReturnUrl, readLastFmReturn } from '~/functions/src/lastFmHandoff'
const STORAGE_KEY = 'duonest_lastfm_login'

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

export function pendingLastFmLogin(state: string) {
  const pending = loadFromStorage<PendingLastFmLogin | null>(STORAGE_KEY, null)
  return pending?.state === state && pending.expiresAt > Date.now() ? pending : null
}

export function clearLastFmLogin(state: string) {
  if (pendingLastFmLogin(state)) saveToStorage(STORAGE_KEY, null)
}

export function parseLastFmAppReturn(url: string) {
  try {
    const callback = new URL(url)
    if (`${callback.protocol}//${callback.host}${callback.pathname}` !== LAST_FM_APP_CALLBACK || callback.username || callback.password) return null
    return readLastFmReturn(callback.searchParams.get('state'), callback.searchParams.get('token'))
  } catch {
    return null
  }
}
